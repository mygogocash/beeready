import type {
	DataExport,
	KeyedQuestion,
	KruAnalysisResponse,
	KruDailyPlanResponse,
	KruMeResponse,
	KruMistakesResponse,
	KruOpenAttemptResponse,
	KruResultResponse,
	KruSessionItem,
	KruSessionsResponse,
} from "@beeready/shared";
import { createExecutionContext, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";

import analysisJson from "../../../content/kru/questions/a-analysis.json";
import englishJson from "../../../content/kru/questions/a-english.json";
import teacherJson from "../../../content/kru/questions/a-teacher.json";
import { type AppEnv, kruRoutes, quizRevisionOf } from "../src/kru/routes";
import { forgetSettings, loadSettings, saveSetting } from "../src/kru/settings";
import { kruObjectName, type UserProgress } from "../src/progress-do";
import { Client } from "./helpers";

const key = new Map<string, KeyedQuestion>(
	([analysisJson, englishJson, teacherJson] as unknown as { questions: KeyedQuestion[] }[]).flatMap((f) =>
		f.questions.map((q) => [q.id, q] as const),
	),
);
const right = (id: string) => key.get(id)!.answerIndex;
const wrong = (id: string) => (right(id) + 1) % key.get(id)!.choices.length;
const REV = quizRevisionOf("a-en-grammar")!;
const ns = exports.UserProgress as unknown as DurableObjectNamespace<UserProgress>;
const DAY_MS = 86_400_000;

let n = 0;
const BASIC_PROFILE = {
	nickname: "มายด์",
	fullName: "",
	birthday: null,
	avatar: { id: "bee", color: "#F6B23E" },
	notebook: { goal: "", why: "", affirmation: "" },
};

async function signUp({ profile = true } = {}): Promise<{ client: Client; userId: string }> {
	const client = new Client();
	const res = await client.post("/api/auth/sign-up/email", {
		name: "มายด์",
		email: `kru-t-${Date.now()}-${n++}@example.com`,
		password: "correct horse 8",
	});
	expect(res.status, JSON.stringify(res.body)).toBe(200);
	const userId = res.body.user.id as string;
	if (profile) expect((await client.put("/api/kru/profile", { ...BASIC_PROFILE, expectUserId: userId })).status).toBe(200);
	return { client, userId };
}

async function joinedDaysAgo(userId: string, days: number) {
	await runInDurableObject(ns.getByName(kruObjectName(userId)), async (_o, state) => {
		state.storage.sql.exec(`UPDATE kru_meta SET value = ? WHERE key = 'enrolled_at'`, String(Date.now() - days * DAY_MS));
	});
}

function page(open: KruOpenAttemptResponse) {
	return { epoch: open.pageEpoch, base: { epoch: open.savedEpoch, seq: open.savedSeq } };
}

function noAnswers(body: unknown) {
	const text = JSON.stringify(body);
	expect(text).not.toContain('"answerIndex"');
	expect(text).not.toContain('"explanation"');
}

afterEach(async () => {
	vi.useRealTimers();
	await env.DB.prepare("DELETE FROM kru_setting WHERE key IN ('learning', 'sessions')").run();
	forgetSettings();
	await loadSettings(env.DB);
});

describe("Issue #44: mistake notebook", () => {
	it("saves wrong & blank answers from quiz, subject set and full set, filters, redoes, and removes on 1 correct answer", async () => {
		const { client, userId } = await signUp();

		// Initially empty
		const empty = await client.get<KruMistakesResponse>("/api/kru/mistakes");
		expect(empty.status).toBe(200);
		expect(empty.body).toEqual({ total: 0, byPart: { a: 0, b: 0, c: 0 }, bySubject: {}, items: [] });
		expect((await client.post("/api/kru/mistakes/start", {})).body).toEqual({ error: "no_mistakes" });
		expect((await client.post("/api/kru/mistakes/start", {})).status).toBe(404);

		// 1) Quiz: 1 wrong, 1 blank, rest right
		const lesson = await client.get<{ quiz: { id: string }[] }>("/api/kru/lessons/a-en-grammar");
		const quizIds = lesson.body.quiz.map((q) => q.id);
		const quizRes = await client.post("/api/kru/lessons/a-en-grammar/quiz", {
			quizRev: REV,
			answers: quizIds.map((id, i) => ({ questionId: id, choice: i === 0 ? wrong(id) : i === 1 ? null : right(id) })),
		});
		expect(quizRes.status).toBe(200);

		// 2) Subject set (a-analysis-1): 1 wrong, rest right
		const subjOpen = await client.post<KruOpenAttemptResponse>("/api/kru/sets/a-analysis-1/start", { timerOn: false });
		const anWrongId = subjOpen.body.questions[0]!.id;
		const subjDone = await client.post(`/api/kru/attempts/${subjOpen.body.attemptId}/submit`, {
			answers: subjOpen.body.questions.map((q) => ({ questionId: q.id, choice: q.id === anWrongId ? wrong(q.id) : right(q.id) })),
			...page(subjOpen.body),
		});
		expect(subjDone.status).toBe(200);

		// 3) Full set (a-full-1): answer kru-gt-01 wrong, and answer anWrongId wrong again to bump wrongCount
		const fullOpen = await client.post<KruOpenAttemptResponse>("/api/kru/sets/a-full-1/start", { timerOn: true });
		const gtWrongId = "kru-gt-01";
		const fullDone = await client.post(`/api/kru/attempts/${fullOpen.body.attemptId}/submit`, {
			answers: fullOpen.body.questions.map((q) => ({
				questionId: q.id,
				choice: q.id === gtWrongId || q.id === anWrongId ? wrong(q.id) : right(q.id),
			})),
			...page(fullOpen.body),
		});
		expect(fullDone.status).toBe(200);

		// Check notebook
		const list = await client.get<KruMistakesResponse>("/api/kru/mistakes");
		expect(list.status).toBe(200);
		expect(list.body.total).toBe(4);
		expect(list.body.byPart).toEqual({ a: 4, b: 0, c: 0 });
		expect(list.body.bySubject).toEqual({ "a-english": 2, "a-analysis": 1, "a-teacher": 1 });
		noAnswers(list.body);

		const bumped = list.body.items.find((i) => i.questionId === anWrongId)!;
		expect(bumped.wrongCount).toBe(2);
		expect(bumped.prompt).toBe(key.get(anWrongId)!.prompt);
		expect(bumped.choices).toEqual(key.get(anWrongId)!.choices);
		expect(bumped.passage).toBe(key.get(anWrongId)!.passage);

		// Redo of one question only; one that is not in the notebook is refused.
		const one = await client.post<KruOpenAttemptResponse>("/api/kru/mistakes/start", { questionId: anWrongId });
		expect(one.status).toBe(201);
		expect(one.body.questions.map((q) => q.id)).toEqual([anWrongId]);
		noAnswers(one.body);
		expect((await client.post("/api/kru/mistakes/start", { questionId: quizIds[2]! })).body).toEqual({ error: "no_mistakes" });
		expect((await client.post("/api/kru/mistakes/start", { questionId: 7 })).status).toBe(400);

		// Filter by part and subject
		const filtered = await client.get<KruMistakesResponse>("/api/kru/mistakes?part=a&subject=a-english");
		expect(filtered.status).toBe(200);
		expect(filtered.body.total).toBe(4);
		expect(filtered.body.items.map((i) => i.questionId).sort()).toEqual([quizIds[0]!, quizIds[1]!].sort());
		expect((await client.get("/api/kru/mistakes?part=z")).status).toBe(404);

		// PDPA export includes mistakes (no answer key)
		const exported = await client.get<DataExport>(`/api/account/export?userId=${userId}`);
		expect(exported.status).toBe(200);
		expect(exported.body.kru?.mistakes?.map((m) => m.questionId).sort()).toEqual(list.body.items.map((i) => i.questionId).sort());
		noAnswers(exported.body.kru);

		// Start redo set for a-english only
		const redo = await client.post<KruOpenAttemptResponse>("/api/kru/mistakes/start", { subjectId: "a-english", limit: 10 });
		expect(redo.status).toBe(201);
		expect(redo.body.set.title).toBe("ทบทวนข้อที่ผิด");
		expect(redo.body.limitSec).toBeNull();
		expect(redo.body.questions).toHaveLength(2);
		noAnswers(redo.body);

		// Open / resume / autosave / submit all work
		expect((await client.get(`/api/kru/attempts/${redo.body.attemptId}`)).status).toBe(409);
		const reopened = await client.post<KruOpenAttemptResponse>(`/api/kru/attempts/${redo.body.attemptId}/open`, {});
		expect(reopened.status).toBe(200);
		const saveRes = await client.put(`/api/kru/attempts/${redo.body.attemptId}/state`, {
			state: { answers: { [quizIds[0]!]: right(quizIds[0]!) }, flagged: [], current: 1 },
			epoch: reopened.body.pageEpoch,
			seq: 1,
			base: { epoch: reopened.body.savedEpoch, seq: reopened.body.savedSeq },
		});
		expect(saveRes.status).toBe(204);

		// Answer quizIds[0] right (removed!), quizIds[1] still wrong (remains!)
		const redoSubmit = await client.post<KruResultResponse>(`/api/kru/attempts/${redo.body.attemptId}/submit`, {
			answers: [
				{ questionId: quizIds[0]!, choice: right(quizIds[0]!) },
				{ questionId: quizIds[1]!, choice: wrong(quizIds[1]!) },
			],
			epoch: reopened.body.pageEpoch,
			base: { epoch: reopened.body.pageEpoch, seq: 1 },
		});
		expect(redoSubmit.status).toBe(200);
		expect(redoSubmit.body.attempt.correct).toBe(1);
		expect(redoSubmit.body.attempt.total).toBe(2);

		// GET finished mistakes attempt works
		const fetched = await client.get<KruResultResponse>(`/api/kru/attempts/${redo.body.attemptId}`);
		expect(fetched.status).toBe(200);
		expect(fetched.body.set.title).toBe("ทบทวนข้อที่ผิด");

		// Verify 1 correct answer removed quizIds[0], wrong one stayed with bumped count
		const after = await client.get<KruMistakesResponse>("/api/kru/mistakes");
		expect(after.body.total).toBe(3);
		expect(after.body.items.some((i) => i.questionId === quizIds[0])).toBe(false);
		expect(after.body.items.find((i) => i.questionId === quizIds[1])?.wrongCount).toBe(2);

		// The trial is over: the list stays, but the passage and the choices don't, and no redo starts.
		await joinedDaysAgo(userId, 400);
		const ended = await client.get<KruMistakesResponse>("/api/kru/mistakes");
		expect(ended.body.total).toBe(3);
		expect(ended.body.items.some((i) => i.choices || i.passage)).toBe(false);
		expect((await client.post("/api/kru/mistakes/start", { questionId: anWrongId })).status).toBe(403);
	});
});

describe("Issue #45: per-subject pass line", () => {
	it("overrides subject passPct from learning settings and preserves exact-line non-rounding", async () => {
		const { client, userId } = await signUp();
		const now = Date.now();

		// 149 right out of 250 = 59.6% exact (must display 59%, below 60%)
		// 7 right out of 10 = 70% exact
		await runInDurableObject(ns.getByName(kruObjectName(userId)), async (_o, state) => {
			for (let i = 0; i < 250; i++) {
				state.storage.sql.exec(
					`INSERT INTO kru_answers (attempt_id, question_id, part_id, subject_id, topic_id, correct, at) VALUES (?, ?, 'a', 'a-english', 'a-en-grammar', ?, ?)`,
					`en-${i}`,
					`kru-en-${i}`,
					i < 149 ? 1 : 0,
					now - 1000,
				);
			}
			for (let i = 0; i < 10; i++) {
				state.storage.sql.exec(
					`INSERT INTO kru_answers (attempt_id, question_id, part_id, subject_id, topic_id, correct, at) VALUES (?, ?, 'a', 'a-teacher', 'a-gt-ethics', ?, ?)`,
					`gt-${i}`,
					`kru-gt-${i}`,
					i < 7 ? 1 : 0,
					now - 1000,
				);
			}
		});

		await saveSetting(env.DB, "learning", { dailyPlanSize: 10, subjectPassPct: { "a-teacher": 75 } });
		forgetSettings();
		await loadSettings(env.DB);

		const res = await client.get<KruAnalysisResponse>("/api/kru/analysis");
		expect(res.status).toBe(200);
		const partA = res.body.analysis.parts.find((p) => p.partId === "a")!;
		const english = partA.subjects.find((s) => s.subjectId === "a-english")!;
		const teacher = partA.subjects.find((s) => s.subjectId === "a-teacher")!;

		// Exact 59.6% stays 59% and near (never rounded up to 60%)
		expect(english.passPct).toBe(60);
		expect(english.pct).toBe(59);
		expect(english.status).toBe("near");

		// Per-subject override 75% makes 70% into 'near' (gap 5)
		expect(teacher.passPct).toBe(75);
		expect(teacher.pct).toBe(70);
		expect(teacher.status).toBe("near");
		expect(teacher.gap).toBe(5);
		// Part pass line remains catalog default (60)
		expect(res.body.analysis.passPct).toBe(60);
	});
});

describe("Issue #46: daily plan & strict Bangkok streak", () => {
	it("respects dailyPlanSize, picks deterministically, tracks streak across Bangkok midnight, and resets strictly on missed day", async () => {
		const { client, userId } = await signUp();
		await saveSetting(env.DB, "learning", { dailyPlanSize: 5, subjectPassPct: {} });
		forgetSettings();
		await loadSettings(env.DB);

		// Day 1 at 23:59 Bangkok (2026-12-18T16:59:00Z)
		const day1Ms = Date.parse("2026-12-18T16:59:00Z");
		vi.setSystemTime(day1Ms);
		const plan1 = await client.get<KruDailyPlanResponse>("/api/kru/daily");
		expect(plan1.status).toBe(200);
		expect(plan1.body).toMatchObject({ day: "2026-12-18", target: 5, doneToday: 0, completed: false, streak: 0, longestStreak: 0, questionCount: 5 });

		// Start twice -> deterministic resume of same attempt
		const start1 = await client.post<KruOpenAttemptResponse>("/api/kru/daily/start", {});
		expect(start1.status).toBe(201);
		expect(start1.body.set.title).toBe("แผนฝึกประจำวัน");
		expect(start1.body.limitSec).toBeNull();
		expect(start1.body.questions).toHaveLength(5);

		const start1Again = await client.post<KruOpenAttemptResponse>("/api/kru/daily/start", {});
		expect(start1Again.status).toBe(200);
		expect(start1Again.body.resumed).toBe(true);
		expect(start1Again.body.attemptId).toBe(start1.body.attemptId);
		expect(start1Again.body.questions.map((q) => q.id)).toEqual(start1.body.questions.map((q) => q.id));

		// Finish Day 1
		const sub1 = await client.post<KruResultResponse>(`/api/kru/attempts/${start1.body.attemptId}/submit`, {
			answers: start1.body.questions.map((q) => ({ questionId: q.id, choice: right(q.id) })),
			...page(start1.body),
		});
		expect(sub1.status).toBe(200);
		const afterDay1 = await client.get<KruDailyPlanResponse>("/api/kru/daily");
		expect(afterDay1.body).toMatchObject({ day: "2026-12-18", doneToday: 5, completed: true, streak: 1, longestStreak: 1 });
		// Today's achievement per ภาค: all 5 answered and right.
		const day1Today = Object.values(afterDay1.body.today ?? {});
		expect(day1Today.reduce((n, t) => n + t.done, 0)).toBe(5);
		expect(day1Today.reduce((n, t) => n + t.right, 0)).toBe(5);

		// Day 2 just after Bangkok midnight (2026-12-18T17:01:00Z = 2026-12-19 00:01+07:00)
		vi.setSystemTime(Date.parse("2026-12-18T17:01:00Z"));
		const beforeDay2 = await client.get<KruDailyPlanResponse>("/api/kru/daily");
		expect(beforeDay2.body).toMatchObject({ day: "2026-12-19", doneToday: 0, completed: false, streak: 1, longestStreak: 1, today: {} });

		const start2 = await client.post<KruOpenAttemptResponse>("/api/kru/daily/start", {});
		expect(start2.status).toBe(201);
		const sub2 = await client.post<KruResultResponse>(`/api/kru/attempts/${start2.body.attemptId}/submit`, {
			answers: start2.body.questions.map((q) => ({ questionId: q.id, choice: right(q.id) })),
			...page(start2.body),
		});
		expect(sub2.status).toBe(200);

		const afterDay2 = await client.get<KruDailyPlanResponse>("/api/kru/daily");
		expect(afterDay2.body).toMatchObject({ day: "2026-12-19", doneToday: 5, completed: true, streak: 2, longestStreak: 2 });

		// Skip Day 3 (2026-12-20) -> on Day 4 (2026-12-21), streak resets strictly to 0 (no grace day)
		vi.setSystemTime(Date.parse("2026-12-21T03:00:00Z"));
		const day4 = await client.get<KruDailyPlanResponse>("/api/kru/daily");
		expect(day4.body).toMatchObject({ day: "2026-12-21", doneToday: 0, completed: false, streak: 0, longestStreak: 2 });

		// Verify user DO recorded kru_days cleanly
		await runInDurableObject(ns.getByName(kruObjectName(userId)), async (_o, state) => {
			const rows = state.storage.sql.exec<{ day: string; questions: number; sets: number }>(`SELECT day, questions, sets FROM kru_days ORDER BY day`).toArray();
			expect(rows).toEqual([
				{ day: "2026-12-18", questions: 5, sets: 1 },
				{ day: "2026-12-19", questions: 5, sets: 1 },
			]);
		});
	});
});

describe("Issue #49: real entitlements, promo extension, /print/all, and providers", () => {
	it("unlocks /api/kru/* and /print/all for active paid pass, rejects revoked pass, and honors active launch promo", async () => {
		const { client, userId } = await signUp();
		await joinedDaysAgo(userId, 40); // trial expired

		// Expired trial: locked
		expect((await client.get<KruMeResponse>("/api/kru/me")).body.planSource).toBe("expired");
		expect((await client.get("/api/kru/lessons/a-en-grammar")).body).toEqual({ error: "trial_ended" });
		expect((await client.get("/api/kru/print/all")).status).toBe(403);

		// Active launch promo extends free access (planSource: 'promo'), /print/all still paid-only
		const now = Date.now();
		await env.DB.prepare(`INSERT INTO promo_claim (user_id, kind, claimed_at, expires_at) VALUES (?, 'promo', ?, ?)`).bind(userId, now - 1000, now + 10 * DAY_MS).run();
		const promoMe = await client.get<KruMeResponse>("/api/kru/me");
		expect(promoMe.body.planSource).toBe("promo");
		expect(promoMe.body.trial).toMatchObject({ state: "trial", hasAccess: true, planSource: "promo" });
		expect(promoMe.body.trial.daysLeft).toBeGreaterThan(0);
		expect((await client.get("/api/kru/lessons/a-en-grammar")).status).toBe(200);
		expect((await client.get("/api/kru/print/all")).body).toEqual({ error: "paid_only" });

		// Remove promo, add active paid pass -> unlocks everything including /print/all
		await env.DB.prepare(`DELETE FROM promo_claim WHERE user_id = ?`).bind(userId).run();
		const expiresAt = now + 30 * DAY_MS;
		await env.DB.prepare(
			`INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at, revoked_at) VALUES (?, ?, 'month', 45, ?, ?, ?, NULL)`,
		).bind(`cs_active_${userId}`, userId, now, now, expiresAt).run();

		// Link a second provider (google) to check providers array
		await env.DB.prepare(
			`INSERT INTO account (id, account_id, provider_id, user_id, created_at, updated_at) VALUES (?, ?, 'google', ?, ?, ?)`,
		).bind(`acc_g_${userId}`, `g_${userId}`, userId, now + 10, now + 10).run();

		const paidMe = await client.get<KruMeResponse>("/api/kru/me");
		expect(paidMe.body.planSource).toBe("pass");
		expect(paidMe.body.passUntil).toBe(expiresAt);
		expect(paidMe.body.trial).toMatchObject({ state: "paid", hasAccess: true, passUntil: expiresAt, planSource: "pass" });
		expect(paidMe.body.user.provider).toBe("email");
		expect(paidMe.body.user.providers).toEqual(["email", "google"]);
		expect((await client.get("/api/kru/lessons/a-en-grammar")).status).toBe(200);
		expect((await client.get("/api/kru/print/all")).status).toBe(200);

		// Revoke pass -> locked again
		await env.DB.prepare(`UPDATE pass SET revoked_at = ? WHERE id = ?`).bind(now, `cs_active_${userId}`).run();
		const revokedMe = await client.get<KruMeResponse>("/api/kru/me");
		expect(revokedMe.body.planSource).toBe("expired");
		expect(revokedMe.body.passUntil).toBeNull();
		expect(revokedMe.body.passPlan).toBeNull();
		expect((await client.get("/api/kru/lessons/a-en-grammar")).body).toEqual({ error: "trial_ended" });
		expect((await client.get("/api/kru/print/all")).status).toBe(403);
	});

	it("treats plan='grant' as trial access (not paid PDFs) and ignores expired paid passes for passPlan", async () => {
		const { client, userId } = await signUp();
		await joinedDaysAgo(userId, 40); // base trial expired
		const now = Date.now();
		// Insert an expired paid pass + an active support grant pass.
		await env.DB.batch([
			env.DB.prepare(
				`INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at, revoked_at) VALUES (?, ?, 'year', 245, ?, ?, ?, NULL)`,
			).bind(`expired_paid_${userId}`, userId, now - 400 * DAY_MS, now - 400 * DAY_MS, now - 35 * DAY_MS),
			env.DB.prepare(
				`INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at, revoked_at) VALUES (?, ?, 'grant', 0, ?, ?, ?, NULL)`,
			).bind(`grant_${userId}`, userId, now - 1000, now - 1000, now + 10 * DAY_MS),
		]);

		const me = await client.get<KruMeResponse>("/api/kru/me");
		expect(me.status).toBe(200);
		expect(me.body.trial).toMatchObject({ state: "trial", hasAccess: true, passUntil: null, planSource: "trial" });
		expect(me.body.trial.daysLeft).toBeGreaterThanOrEqual(9);
		expect(me.body.passUntil).toBeNull();
		expect(me.body.passPlan).toBeNull();

		// Lessons are unlocked by the support grant, but paid-only PDF exports remain blocked.
		expect((await client.get("/api/kru/lessons/a-en-grammar")).status).toBe(200);
		expect((await client.get("/api/kru/lessons/a-en-grammar/print")).status).toBe(403);
		expect((await client.get("/api/kru/lessons/a-en-grammar/print")).body).toEqual({ error: "paid_only" });
		expect((await client.get("/api/kru/print/all")).status).toBe(403);
		expect((await client.get("/api/kru/print/all")).body).toEqual({ error: "paid_only" });
	});
});

describe("Issue #50: session eviction and active sessions API", () => {
	it("returns session_evicted when isSessionEvicted is true, and lists/revokes sessions via KruDeps DI", async () => {
		let evicted = true;
		let signedIn = false;
		const sessions: KruSessionItem[] = [
			{ id: "s1", createdAt: 2000, updatedAt: 2000, ipAddress: "1.2.3.4", userAgent: "Phone", current: true },
			{ id: "s2", createdAt: 1000, updatedAt: 1500, ipAddress: "5.6.7.8", userAgent: "Laptop", current: false },
		];

		const app = new Hono<AppEnv>();
		app.route(
			"/api/kru",
			kruRoutes({
				user: async () => null,
				userSession: async () =>
					signedIn
						? {
								user: { id: "u-di-test", name: "Test", email: "di@example.com", createdAt: Date.now() },
								sessionId: "s1",
							}
						: null,
				isSessionEvicted: async () => evicted,
				listSessions: async (_db, _userId, currentId) => sessions.map((s) => ({ ...s, current: s.id === currentId })),
				revokeSession: async (_db, _userId, sessionId) => {
					const idx = sessions.findIndex((s) => s.id === sessionId);
					if (idx === -1) return false;
					sessions.splice(idx, 1);
					return true;
				},
				progress: () => ns,
			}),
		);

		const call = async (path: string, init?: RequestInit) => {
			const ctx = createExecutionContext();
			const res = await app.fetch(new Request(`http://localhost${path}`, init), env as unknown as AppEnv["Bindings"], ctx);
			await waitOnExecutionContext(ctx);
			return res;
		};

		// Evicted session -> 401 session_evicted
		const evictedRes = await call("/api/kru/me");
		expect(evictedRes.status).toBe(401);
		expect(await evictedRes.json()).toEqual({ error: "session_evicted" });

		// Ordinary missing session -> 401 unauthorized
		evicted = false;
		const unauthRes = await call("/api/kru/me");
		expect(unauthRes.status).toBe(401);
		expect(await unauthRes.json()).toEqual({ error: "unauthorized" });

		// Signed in: GET/DELETE /api/kru/sessions
		signedIn = true;
		await saveSetting(env.DB, "sessions", { maxDevices: 3 });
		forgetSettings();
		await loadSettings(env.DB);

		const listRes = await call("/api/kru/sessions");
		expect(listRes.status).toBe(200);
		const listBody = (await listRes.json()) as KruSessionsResponse;
		expect(listBody.maxDevices).toBe(3);
		expect(listBody.sessions).toHaveLength(2);
		expect(listBody.sessions[0]).toMatchObject({ id: "s1", current: true });

		expect((await call("/api/kru/sessions/s2", { method: "DELETE" })).status).toBe(204);
		expect((await call("/api/kru/sessions/s2", { method: "DELETE" })).status).toBe(404);
	});
});
