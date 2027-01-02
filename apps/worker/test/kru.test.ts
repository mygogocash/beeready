import type {
	DataExport,
	KeyedQuestion,
	KruAnalysisResponse,
	KruCalendarResponse,
	KruHistoryResponse,
	KruLessonResponse,
	KruPrintResponse,
	KruMeResponse,
	KruOpenAttemptResponse,
	KruSetPrintResponse,
	KruQuizResponse,
	KruResultResponse,
} from "@beeready/shared";
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import analysisJson from "../../../content/kru/questions/a-analysis.json";
import englishJson from "../../../content/kru/questions/a-english.json";
import teacherJson from "../../../content/kru/questions/a-teacher.json";
import { validateKruContent } from "../src/kru/content";
import { quizRevisionOf } from "../src/kru/routes";
import { forgetSettings, saveSetting } from "../src/kru/settings";
import type { Env } from "../src/env";

/** The grammar lesson's quiz revision, as its page sends it with every check. */
const REV = quizRevisionOf("a-en-grammar")!;
import { kruObjectName, type UserProgress } from "../src/progress-do";
import { hashPassword, verifyPassword } from "../src/kru/password";
import { ORPHAN_RETRY_MS, eraseOrphanKru, finishPurges } from "../src/user-deletion";
import { Client, inOneRateLimitWindow, signInGuest } from "./helpers";

const key = new Map<string, KeyedQuestion>(
	([analysisJson, englishJson, teacherJson] as unknown as { questions: KeyedQuestion[] }[]).flatMap((f) =>
		f.questions.map((q) => [q.id, q] as const),
	),
);
const right = (id: string) => key.get(id)!.answerIndex;
const wrong = (id: string) => (right(id) + 1) % key.get(id)!.choices.length;

const ns = exports.UserProgress as unknown as DurableObjectNamespace<UserProgress>;

let n = 0;
const BASIC_PROFILE = { nickname: "มายด์", fullName: "", birthday: null, avatar: { id: "bee", color: "#F6B23E" }, notebook: { goal: "", why: "", affirmation: "" } };

/** A new email account; with `profile` (default) it has done register step 1, which starts the trial. */
async function signUp({ profile = true } = {}): Promise<{ client: Client; userId: string }> {
	const client = new Client();
	const res = await client.post("/api/auth/sign-up/email", {
		name: "มายด์",
		email: `kru-${Date.now()}-${n++}@example.com`,
		password: "correct horse 8",
	});
	expect(res.status, JSON.stringify(res.body)).toBe(200);
	const userId = res.body.user.id as string;
	if (profile) expect((await client.put("/api/kru/profile", { ...BASIC_PROFILE, expectUserId: userId })).status).toBe(200);
	return { client, userId };
}

/** Moves the learner's joining date back, as if they joined `days` ago. */
async function joinedDaysAgo(userId: string, days: number) {
	await runInDurableObject(ns.getByName(kruObjectName(userId)), async (_o, state) => {
		state.storage.sql.exec(`UPDATE kru_meta SET value = ? WHERE key = 'enrolled_at'`, String(Date.now() - days * 86_400_000));
	});
}

function noAnswers(body: unknown) {
	const text = JSON.stringify(body);
	expect(text).not.toContain('"answerIndex"');
	expect(text).not.toContain('"explanation"');
}

/** Sends as the page a start gave (its own number), taking over from the empty state it began with. */
function page(open: KruOpenAttemptResponse) {
	return { epoch: open.pageEpoch, base: { epoch: open.savedEpoch, seq: open.savedSeq } };
}

describe("kru content", () => {
	it("is consistent with the catalog", () => {
		expect(validateKruContent()).toEqual([]);
	});
});

describe("passwords", () => {
	it("hash and verify with PBKDF2", async () => {
		const hash = await hashPassword("รหัสผ่าน 1234");
		expect(hash).toMatch(/^pbkdf2-sha256\$100000\$/);
		expect(await verifyPassword({ hash, password: "รหัสผ่าน 1234" })).toBe(true);
		expect(await verifyPassword({ hash, password: "รหัสผ่าน 1235" })).toBe(false);
		expect(await verifyPassword({ hash: "scrypt$x", password: "a" })).toBe(false);
	});
});

describe("kru accounts", () => {
	it("needs a signed-in account, not a guest", async () => {
		expect((await new Client().get("/api/kru/me")).status).toBe(401);
		const guest = await signInGuest();
		expect((await guest.get("/api/kru/me")).body).toEqual({ error: "account_required" });
	});

	it("saves lessons and answered questions (บันทึกไว้)", async () => {
		const { client } = await signUp();
		expect((await client.put("/api/kru/saved", { kind: "lesson", id: "a-en-grammar", saved: true })).status).toBe(200);
		expect((await client.put("/api/kru/saved", { kind: "lesson", id: "no-such-lesson", saved: true })).status).toBe(404);
		const lesson = await client.get<KruLessonResponse>("/api/kru/lessons/a-en-grammar");
		// The admin lesson table counts this reader once.
		let reads = 0;
		for (let i = 0; i < 20 && !reads; i++) {
			reads = (await env.DB.prepare("SELECT COUNT(*) AS n FROM lesson_read WHERE lesson_id = 'a-en-grammar' AND user_id = ?").bind((await client.me()).id).first<number>("n")) ?? 0;
			if (!reads) await new Promise((r) => setTimeout(r, 25));
		}
		expect(reads).toBe(1);
		const q = lesson.body.quiz[0]!;
		const where = { partId: lesson.body.info.partId, subjectId: lesson.body.info.subjectId };
		// Not answered yet: its answer key must not be reachable through the saved list.
		expect((await client.put("/api/kru/saved", { kind: "question", id: q.id, saved: true, ...where })).status).toBe(403);
		await client.post("/api/kru/lessons/a-en-grammar/quiz", { answers: lesson.body.quiz.map((x) => ({ questionId: x.id, choice: 0 })), quizRev: lesson.body.quizRev });
		expect((await client.put("/api/kru/saved", { kind: "question", id: q.id, saved: true, ...where })).status).toBe(200);
		const saved = await client.get<{ lessons: { lessonId: string }[]; questions: { questionId: string; review: { answerIndex: number } }[] }>("/api/kru/saved");
		expect(saved.body.lessons.map((l) => l.lessonId)).toEqual(["a-en-grammar"]);
		expect(saved.body.questions.map((x) => x.questionId)).toEqual([q.id]);
		expect(typeof saved.body.questions[0]!.review.answerIndex).toBe("number");
		expect((await client.put("/api/kru/saved", { kind: "lesson", id: "a-en-grammar", saved: false })).status).toBe(200);
		expect((await client.get<{ lessons: unknown[] }>("/api/kru/saved")).body.lessons).toEqual([]);
	});

	it("keeps usernames unique across learners (lower case, freed on change)", async () => {
		const a = await signUp({ profile: false });
		const b = await signUp({ profile: false });
		const name = `mind_${Math.random().toString(36).slice(2, 8)}`;
		expect((await a.client.get(`/api/kru/username?u=${name}`)).body).toEqual({ username: name, available: true });
		// A number may come first; capitals are the same name in lower case.
		expect((await a.client.get("/api/kru/username?u=1Abc")).body).toEqual({ username: "1abc", available: true });
		for (const bad of ["...", "_._", "0812345678", "88_1", "ab", "a".repeat(21), "มายด์", "a-b", "_admin"]) {
			expect((await a.client.get(`/api/kru/username?u=${encodeURIComponent(bad)}`)).body).toMatchObject({ available: false, error: expect.any(String) });
		}
		expect((await a.client.get("/api/kru/username?u=admin")).body).toMatchObject({ available: false });
		const saved = await a.client.put("/api/kru/profile", { ...BASIC_PROFILE, username: name.toUpperCase(), expectUserId: a.userId });
		expect(saved.status).toBe(200);
		expect((saved.body as { profile: { username: string } }).profile.username).toBe(name);
		expect((await b.client.get(`/api/kru/username?u=${name}`)).body).toEqual({ username: name, available: false });
		const taken = await b.client.put("/api/kru/profile", { ...BASIC_PROFILE, username: name, expectUserId: b.userId });
		expect(taken.status).toBe(409);
		expect(taken.body).toMatchObject({ error: "invalid_profile", fields: { username: expect.any(String) } });
		// Saving the same name again is fine for its owner; a new name frees the old one.
		expect((await a.client.put("/api/kru/profile", { username: name, partial: true, expectUserId: a.userId })).status).toBe(200);
		expect((await a.client.put("/api/kru/profile", { username: `${name}x`, partial: true, expectUserId: a.userId })).status).toBe(200);
		expect((await b.client.put("/api/kru/profile", { ...BASIC_PROFILE, username: name, expectUserId: b.userId })).status).toBe(200);
	});

	it("signs up with email, starts the 30-day trial and saves the 2-step profile", async () => {
		const { client, userId } = await signUp({ profile: false });
		const me = await client.get<KruMeResponse>("/api/kru/me");
		expect(me.status).toBe(200);
		expect(me.body.user.provider).toBe("email");
		expect(me.body.trial).toMatchObject({ state: "trial", daysLeft: 30, hasAccess: true });
		expect(me.body.profile).toBeNull();

		const bad = await client.put("/api/kru/profile", { expectUserId: userId, nickname: "", birthday: "2030-01-01" });
		expect(bad.status).toBe(400);
		expect(Object.keys(bad.body.fields).sort()).toEqual(["birthday", "nickname"]);

		const profile = {
			nickname: "มายด์",
			fullName: "มายด์ ใจดี",
			birthday: "2000-02-14",
			avatar: { id: "owl", color: "#CFE8C9" },
			notebook: { goal: "สอบติดครูผู้ช่วยรอบนี้", why: "", affirmation: "ฉันทำได้" },
		};
		// A form filled for another account (another tab signed in meanwhile) is refused.
		expect((await client.put("/api/kru/profile", { ...profile, expectUserId: "someone-else" })).body).toEqual({ error: "account_changed" });
		expect((await client.put("/api/kru/profile", profile)).status).toBe(400);
		// Lessons and practice wait for the profile (it starts the trial).
		expect((await client.get("/api/kru/lessons/a-en-grammar")).body).toEqual({ error: "profile_required" });
		expect((await client.post("/api/kru/sets/a-english-1/start", {})).body).toEqual({ error: "profile_required" });
		const saved = await client.put("/api/kru/profile", { ...profile, expectUserId: userId });
		expect(saved.status, JSON.stringify(saved.body)).toBe(200);
		expect((await client.get<KruMeResponse>("/api/kru/me")).body.profile).toEqual(profile);

		// A partial save changes only its own fields: another tab's older copy can't put back others.
		const notebook = { goal: "ติดรอบนี้", why: "อยากสอนเด็ก", affirmation: "" };
		expect((await client.put("/api/kru/profile", { notebook, partial: true, expectUserId: userId })).status).toBe(200);
		expect((await client.put("/api/kru/profile", { nickname: "มาย", partial: true, expectUserId: userId })).status).toBe(200);
		expect((await client.get<KruMeResponse>("/api/kru/me")).body.profile).toEqual({ ...profile, nickname: "มาย", notebook });
		expect((await client.put("/api/kru/profile", { nickname: "", partial: true, expectUserId: userId })).status).toBe(400);
		// A late step 1 from another tab (create only) keeps the profile already saved.
		const late = await client.put<{ profile: unknown }>("/api/kru/profile", { ...profile, nickname: "late", ifAbsent: true, expectUserId: userId });
		expect(late.status).toBe(200);
		expect(late.body.profile).toEqual({ ...profile, nickname: "มาย", notebook });
		expect((await client.get<KruMeResponse>("/api/kru/me")).body.profile).toEqual({ ...profile, nickname: "มาย", notebook });
	});

	it("signs in again with the password", async () => {
		const client = new Client();
		const email = `again-${Date.now()}@example.com`;
		expect((await client.post("/api/auth/sign-up/email", { name: "a", email, password: "honey-pass-12" })).status).toBe(200);
		const other = new Client();
		expect((await other.post("/api/auth/sign-in/email", { email, password: "nope-nope" })).status).toBe(401);
		expect((await other.post("/api/auth/sign-in/email", { email, password: "honey-pass-12" })).status).toBe(200);
		expect((await other.get("/api/kru/me")).status).toBe(200);
	});
});

describe("kru lessons", () => {
	it("serves a lesson without answers, records reading and scores the 5-question quiz", async () => {
		const { client, userId } = await signUp();
		const res = await client.get<KruLessonResponse>("/api/kru/lessons/a-en-grammar");
		expect(res.status).toBe(200);
		expect(res.body.quiz).toHaveLength(5);
		expect(res.body.understanding).toBeNull();
		noAnswers(res.body);

		expect((await client.get("/api/kru/lessons/a-no-such-lesson")).status).toBe(404); // unknown lesson

		const reading = await client.put("/api/kru/lessons/a-en-grammar/reading", { seen: ["diff", "bogus"] });
		expect(reading.body.seen).toEqual(["diff"]);
		await client.put("/api/kru/lessons/a-en-grammar/reading", { seen: ["formula"] });
		// Reading queued for another account (a tab that was signed in as someone else) is refused.
		expect((await client.put("/api/kru/lessons/a-en-grammar/reading", { seen: ["quiz"], expectUserId: "someone-else" })).body).toEqual({ error: "account_changed" });
		expect((await client.get<KruLessonResponse>("/api/kru/lessons/a-en-grammar")).body.seen).toEqual(["diff", "formula"]);

		const ids = res.body.quiz.map((q) => q.id);
		const quiz = await client.post<KruQuizResponse>("/api/kru/lessons/a-en-grammar/quiz", {
			answers: ids.map((id, i) => ({ questionId: id, choice: i < 4 ? right(id) : wrong(id) })),
			quizRev: res.body.quizRev,
		});
		expect(quiz.status).toBe(200);
		expect(quiz.body).toMatchObject({ correct: 4, total: 5, pct: 80 });
		expect(quiz.body.review[4]).toMatchObject({ correct: false, answerIndex: right(ids[4]!) });

		const cards = await client.get("/api/kru/lessons");
		expect(cards.body.understanding["a-en-grammar"]).toBe(80);
		expect(cards.body.understanding["a-an-series"]).toBeNull();

		const badQuiz = await client.post("/api/kru/lessons/a-en-grammar/quiz", { answers: [{ questionId: "kru-en-01", choice: 0 }], quizRev: REV });
		expect(badQuiz.status).toBe(400);

		// A retry of the same check (same submission id) is recorded once, with its first answers.
		const submissionId = crypto.randomUUID();
		const allRight = ids.map((id) => ({ questionId: id, choice: right(id) }));
		const first = await client.post<KruQuizResponse>("/api/kru/lessons/a-en-grammar/quiz", { answers: allRight, submissionId, quizRev: REV });
		const again = await client.post<KruQuizResponse>("/api/kru/lessons/a-en-grammar/quiz", { answers: allRight, submissionId, quizRev: REV });
		expect(again.body).toEqual(first.body);
		// A retry answers from the record even with answers the quiz would not take now.
		expect((await client.post<KruQuizResponse>("/api/kru/lessons/a-en-grammar/quiz", { answers: [], submissionId, quizRev: REV })).body).toEqual(first.body);
		// Answers to an earlier version of the quiz are refused; the current version is scored.
		expect(res.body.quizRev).toMatch(/^[0-9a-f]{8}$/);
		expect((await client.post("/api/kru/lessons/a-en-grammar/quiz", { answers: allRight, quizRev: "00000000" })).body).toEqual({ error: "quiz_changed" });
		// A page from before revisions sends none: refused the same way (it can't say what it answered).
		expect((await client.post("/api/kru/lessons/a-en-grammar/quiz", { answers: allRight })).body).toEqual({ error: "quiz_changed" });
		expect(res.body.quizRev).toBe(REV);
		expect((await client.post("/api/kru/lessons/a-en-grammar/quiz", { answers: allRight, quizRev: res.body.quizRev })).status).toBe(200);
		await runInDurableObject(ns.getByName(kruObjectName(userId)), async (_o, state) => {
			const rows = state.storage.sql.exec(`SELECT COUNT(*) AS n, SUM(finished_at IS NULL) AS open FROM kru_attempts WHERE id = ?`, submissionId).toArray()[0] as { n: number; open: number };
			expect(rows).toEqual({ n: 1, open: 0 });
		});
	});
});

describe("kru print", () => {
	it("keeps lesson and whole-set PDF export for paid plans", async () => {
		const { client } = await signUp();
		// A trial learner can print neither one lesson nor the whole set (PDF export is paid only).
		expect((await client.get("/api/kru/lessons/a-en-grammar/print")).body).toEqual({ error: "paid_only" });
		expect((await client.get("/api/kru/print/all")).body).toEqual({ error: "paid_only" });
		expect((await client.get("/api/kru/sets/a-english-1/print")).body).toEqual({ error: "paid_only" });
	});

	it("needs the profile, like the lesson itself", async () => {
		const { client } = await signUp({ profile: false });
		expect((await client.get("/api/kru/lessons/a-en-grammar/print")).body).toEqual({ error: "profile_required" });
		expect((await client.get("/api/kru/sets/a-english-1/print")).body).toEqual({ error: "profile_required" });
	});

	it("gives a paid learner a set's questions for paper, never the answers", async () => {
		const { client } = await signUp();
		const userId = (await client.get<KruMeResponse>("/api/kru/me")).body.user.id;
		const now = Date.now();
		await env.DB.prepare(
			`INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at, revoked_at) VALUES (?, ?, 'month', 45, ?, ?, ?, NULL)`,
		).bind(`cs_print_${userId}`, userId, now, now, now + 86_400_000).run();
		const res = await client.get<KruSetPrintResponse>("/api/kru/sets/a-english-1/print");
		expect(res.status).toBe(200);
		expect(res.body.set).toMatchObject({ id: "a-english-1", kind: "subject", sections: [] });
		noAnswers(res.body);
		expect(JSON.stringify(res.body)).not.toMatch(/answerIndex|explanation/);
		// The same questions in the same order as the set on screen, so the sheet's numbers match.
		const start = await client.post<KruOpenAttemptResponse>("/api/kru/sets/a-english-1/start", { timerOn: false });
		expect(res.body.set.questions.map((q) => q.id)).toEqual(start.body.questions.map((q) => q.id));
		expect((await client.get("/api/kru/sets/nope/print")).status).toBe(404);
	});
});

describe("kru practice", () => {
	it("starts a set with the suggested timer, resumes it, saves state and scores it", async () => {
		const { client } = await signUp();
		const start = await client.post<KruOpenAttemptResponse>("/api/kru/sets/a-english-1/start", { timerOn: true });
		expect(start.status).toBe(201);
		expect(start.body.limitSec).toBe(15 * 60);
		expect(start.body.questions).toHaveLength(10);
		noAnswers(start.body);

		const again = await client.post<KruOpenAttemptResponse>("/api/kru/sets/a-english-1/start", { timerOn: false });
		expect(again.body).toMatchObject({ attemptId: start.body.attemptId, resumed: true });

		const ids = start.body.questions.map((q) => q.id);
		const state = { answers: { [ids[0]!]: 1 }, flagged: [ids[2]], current: 3 };
		// A start gets a page number of its own (never that of a page already running the attempt).
		expect(again.body.pageEpoch).toBeGreaterThan(start.body.pageEpoch);
		expect((await client.put(`/api/kru/attempts/${start.body.attemptId}/state`, { state, epoch: again.body.pageEpoch, seq: 1, base: { epoch: 0, seq: 0 } })).status).toBe(204);
		// A choice the question doesn't have (4 choices: 0-3) is refused.
		const badChoice = { answers: { [ids[0]!]: 9 }, flagged: [], current: 0 };
		expect((await client.put(`/api/kru/attempts/${start.body.attemptId}/state`, { state: badChoice })).status).toBe(400);
		const open = await client.post<KruOpenAttemptResponse>(`/api/kru/attempts/${start.body.attemptId}/open`, {});
		expect(open.body.state).toEqual({ ...state, at: {} });

		// Each page that opens the attempt gets a number from the server; only the newest page's
		// saves count, in order, whatever the device clocks say.
		const url = `/api/kru/attempts/${start.body.attemptId}/state`;
		const pageA = open.body.pageEpoch;
		const pageB = (await client.post<KruOpenAttemptResponse>(`/api/kru/attempts/${start.body.attemptId}/open`, {})).body.pageEpoch;
		expect(pageB).toBeGreaterThan(pageA);
		const newer = { answers: { [ids[0]!]: 2 }, flagged: [], current: 4 };
		// A newer page takes over from the saved state it was given (base).
		const baseB = { epoch: open.body.savedEpoch, seq: open.body.savedSeq };
		expect((await client.put(url, { state: newer, epoch: pageB, seq: 2, base: baseB })).status).toBe(204);
		expect((await client.put(url, { state, epoch: pageB, seq: 1 })).body).toEqual({ error: "stale_page" }); // late, same page
		expect((await client.put(url, { state, epoch: pageA, seq: 99 })).body).toEqual({ error: "stale_page" }); // the older page
		const kept = await client.post<KruOpenAttemptResponse>(`/api/kru/attempts/${start.body.attemptId}/open`, {});
		expect(kept.body.state).toEqual({ ...newer, at: {} });
		// Change times are kept with the answers (pages merge by them); malformed ones are refused.
		expect((await client.put(url, { state: { ...newer, at: { "a:nope": 1 } }, epoch: kept.body.pageEpoch, seq: 1, base: { epoch: kept.body.savedEpoch, seq: kept.body.savedSeq } })).status).toBe(400);
		expect((await client.put(url, { state: { ...newer, at: { [`a:${ids[0]}`]: -5 } }, epoch: kept.body.pageEpoch, seq: 1, base: { epoch: kept.body.savedEpoch, seq: kept.body.savedSeq } })).status).toBe(400);
		// The same save again (a retry) is fine; one without page and number is refused once a page runs it.
		const pageC = kept.body.pageEpoch;
		// The state is the save of page B: a device copy from B or later is newer than it.
		expect(kept.body.savedEpoch).toBe(pageB);
		const baseC = { epoch: kept.body.savedEpoch, seq: kept.body.savedSeq };
		expect((await client.put(url, { state: newer, epoch: pageC, seq: 1, base: baseC })).status).toBe(204);
		expect((await client.put(url, { state: newer, epoch: pageC, seq: 1, base: baseC })).status).toBe(204);
		expect((await client.put(url, { state })).body).toEqual({ error: "stale_page" });
		// A submit from a page that is no longer the running one is refused and finishes nothing.
		const submitUrl = `/api/kru/attempts/${start.body.attemptId}/submit`;
		expect((await client.post(submitUrl, { answers: [], epoch: pageB })).body).toEqual({ error: "stale_page" });
		expect((await client.post(submitUrl, { answers: [] })).body).toEqual({ error: "stale_page" }); // no page given
		const pageD = await client.post<KruOpenAttemptResponse>(`/api/kru/attempts/${start.body.attemptId}/open`, {});
		expect(pageD.body.status).toBe("open");

		const history1 = await client.get<KruHistoryResponse>("/api/kru/history?part=a");
		expect(history1.body.inProgress.map((r) => r.setId)).toEqual(["a-english-1"]);
		expect(history1.body.nextSet?.id).toBe("a-full-1");
		// With one subject picked, the next new set is that subject's.
		expect(history1.body.nextBySubject["a-analysis"]?.subjectId).toBe("a-analysis");

		// A page that opened but never saved (its open answer lost) doesn't take over: the page
		// before it can still save and submit, until the newer page saves once.
		const openE = (await client.post<KruOpenAttemptResponse>(`/api/kru/attempts/${start.body.attemptId}/open`, {})).body;
		const pageE = openE.pageEpoch;
		expect(pageD.body.savedSeq).toBe(1);
		const byC = { answers: { ...newer.answers, [ids[5]!]: 0 }, flagged: [], current: 4 };
		expect((await client.put(url, { state: byC, epoch: pageC, seq: 2 })).status).toBe(204);
		// Page E's first save builds on the state it opened with, older than C's save since: refused
		// with the state now stored, so E merges C's answer instead of wiping it.
		const fromOpen = { epoch: openE.savedEpoch, seq: openE.savedSeq };
		const conflict = await client.put(url, { state: newer, epoch: pageE, seq: 1, base: fromOpen });
		expect(conflict.status).toBe(409);
		expect(conflict.body).toEqual({ error: "snapshot_changed", epoch: pageC, seq: 2, state: { ...byC, at: {} } });
		// A submit from E before it merged is refused the same way, and finishes nothing.
		expect((await client.post(submitUrl, { answers: [], epoch: pageE, base: fromOpen })).body).toMatchObject({ error: "snapshot_changed" });
		expect((await client.put(url, { state: byC, epoch: pageE, seq: 2, base: { epoch: pageC, seq: 2 } })).status).toBe(204);
		expect((await client.put(url, { state: newer, epoch: pageC, seq: 3 })).body).toEqual({ error: "stale_page" });

		const answers = ids.map((id, i) => ({ questionId: id, choice: i < 7 ? right(id) : wrong(id) }));
		const done = await client.post<KruResultResponse>(`/api/kru/attempts/${start.body.attemptId}/submit`, { answers, epoch: pageE });
		expect(done.status).toBe(200);
		expect(done.body).toMatchObject({ status: "finished", passed: true, attempt: { correct: 7, total: 10, answered: 10 } });
		expect(done.body.celebration?.badges).toContain("first-pass");
		expect(done.body.review.filter((r) => !r.correct)).toHaveLength(3);
		expect(done.body.byTopic.reduce((s, t) => s + t.total, 0)).toBe(10);
		// The admin set table counts this learner once for the set.
		let runs = 0;
		for (let i = 0; i < 20 && !runs; i++) {
			runs = (await env.DB.prepare("SELECT COUNT(*) AS n FROM set_run WHERE set_id = 'a-english-1' AND user_id = ?").bind((await client.me()).id).first<number>("n")) ?? 0;
			if (!runs) await new Promise((r) => setTimeout(r, 25));
		}
		expect(runs).toBe(1);

		// A second submit returns the same result; the เฉลย stays viewable.
		const repeat = await client.post<KruResultResponse>(`/api/kru/attempts/${start.body.attemptId}/submit`, { answers: [] });
		expect(repeat.body.attempt.correct).toBe(7);
		expect((await client.get<KruResultResponse>(`/api/kru/attempts/${start.body.attemptId}`)).body.status).toBe("finished");

		const history = await client.get<KruHistoryResponse>("/api/kru/history?part=a");
		expect(history.body.passed.map((r) => r.pct)).toEqual([70]);
		expect(history.body.inProgress).toEqual([]);

		const analysis = await client.get<KruAnalysisResponse>("/api/kru/analysis");
		expect(analysis.body.empty).toBe(false);
		expect(analysis.body.analysis.parts[0]).toMatchObject({ partId: "a", pct: 70 });
		expect(analysis.body.analysis.focusPartId).toBe("a");
	});

	it("refuses malformed bodies and choices that are not whole numbers, and leaves skipped questions out of the analysis", async () => {
		const { client } = await signUp();
		// Not JSON: refused, no attempt (and no timer) started.
		expect((await client.request("POST", "/api/kru/sets/a-english-1/start", undefined, { raw: "{timerOn:" })).status).toBe(400);
		expect((await client.get<KruHistoryResponse>("/api/kru/history?part=a")).body.inProgress).toEqual([]);
		// No body at all still means the defaults.
		const a = await client.request<KruOpenAttemptResponse>("POST", "/api/kru/sets/a-english-1/start");
		expect(a.status).toBe(201);
		const ids = a.body.questions.map((q) => q.id);
		const submit = `/api/kru/attempts/${a.body.attemptId}/submit`;
		const base = { epoch: 0, seq: 0 };
		// false and "0" are not choice 0.
		expect((await client.post(submit, { answers: [{ questionId: ids[0], choice: false }], epoch: a.body.pageEpoch, base })).body).toEqual({ error: "invalid_answers" });
		expect((await client.post(submit, { answers: [{ questionId: ids[0], choice: "0" }], epoch: a.body.pageEpoch, base })).body).toEqual({ error: "invalid_answers" });
		expect((await client.post(submit, { answers: [{ questionId: ids[0], choice: { toString: 1 } }], epoch: a.body.pageEpoch, base })).body).toEqual({ error: "invalid_answers" });
		// An empty submission scores 0 but adds nothing to the analysis (no question was answered).
		const done = await client.post<KruResultResponse>(submit, { answers: [], epoch: a.body.pageEpoch, base });
		expect(done.body.attempt).toMatchObject({ answered: 0, correct: 0 });
		expect(done.body.review).toHaveLength(ids.length);
		expect((await client.get<KruAnalysisResponse>("/api/kru/analysis")).body.empty).toBe(true);
	});

	it("locks the full set's time, and a restart drops only the unfinished try it names", async () => {
		const { client } = await signUp();
		const a = await client.post<KruOpenAttemptResponse>("/api/kru/sets/a-full-1/start", { timerOn: false, minutes: 5 });
		expect(a.body.limitSec).toBe(300 * 60);
		expect(a.body.questions).toHaveLength(30);
		const b = await client.post<KruOpenAttemptResponse>("/api/kru/sets/a-full-1/start", { discardId: a.body.attemptId });
		expect(b.status).toBe(201);
		expect(b.body.attemptId).not.toBe(a.body.attemptId);
		expect((await client.get(`/api/kru/attempts/${a.body.attemptId}`)).status).toBe(404);
		// A repeated (stale) restart naming the old try resumes the new one instead of dropping it.
		const c = await client.post<KruOpenAttemptResponse>("/api/kru/sets/a-full-1/start", { discardId: a.body.attemptId });
		expect(c.body).toMatchObject({ attemptId: b.body.attemptId, resumed: true });
	});

	it("scores a full set by subject marks, not question count", async () => {
		const { client } = await signUp();
		const a = await client.post<KruOpenAttemptResponse>("/api/kru/sets/a-full-1/start", {});
		// All English and Good teacher right, all Analysis wrong: 20 of 30 questions, but 100 of 200 marks.
		const answers = a.body.questions.map((q) => ({ questionId: q.id, choice: q.subjectId === "a-analysis" ? wrong(q.id) : right(q.id) }));
		const done = await client.post<KruResultResponse>(`/api/kru/attempts/${a.body.attemptId}/submit`, { answers, ...page(a.body) });
		expect(done.body.attempt).toMatchObject({ correct: 20, total: 30, pct: 50 });
		expect(done.body.passed).toBe(false);
		const history = await client.get<KruHistoryResponse>("/api/kru/history?part=a");
		expect(history.body.below.map((r) => r.pct)).toEqual([50]);
	});

	it("scores a full set with the subject marks kept at its start", async () => {
		const { client, userId } = await signUp();
		const a = await client.post<KruOpenAttemptResponse>("/api/kru/sets/a-full-1/start", {});
		// As if the attempt had started under other marks (English 100, Analysis and Good teacher 50).
		await runInDurableObject(ns.getByName(kruObjectName(userId)), async (_o, state) => {
			const row = state.storage.sql.exec(`SELECT info FROM kru_attempts WHERE id = ?`, a.body.attemptId).toArray()[0] as { info: string };
			const info = JSON.parse(row.info) as { subjectMarks: Record<string, number> };
			expect(info.subjectMarks).toEqual({ "a-analysis": 100, "a-english": 50, "a-teacher": 50 });
			info.subjectMarks = { "a-analysis": 50, "a-english": 100, "a-teacher": 50 };
			state.storage.sql.exec(`UPDATE kru_attempts SET info = ? WHERE id = ?`, JSON.stringify(info), a.body.attemptId);
		});
		const answers = a.body.questions.map((q) => ({ questionId: q.id, choice: q.subjectId === "a-analysis" ? wrong(q.id) : right(q.id) }));
		const done = await client.post<KruResultResponse>(`/api/kru/attempts/${a.body.attemptId}/submit`, { answers, ...page(a.body) });
		expect(done.body.attempt).toMatchObject({ correct: 20, total: 30, pct: 75 });
	});

	it("takes no new answers for a timed set after its time is up", async () => {
		const { client, userId } = await signUp();
		const a = await client.post<KruOpenAttemptResponse>("/api/kru/sets/a-english-1/start", { timerOn: true, minutes: 1 });
		const ids = a.body.questions.map((q) => q.id);
		const inTime = { answers: { [ids[0]!]: right(ids[0]!) }, flagged: [], current: 0 };
		expect((await client.put(`/api/kru/attempts/${a.body.attemptId}/state`, { state: inTime, ...page(a.body), seq: 1 })).status).toBe(204);
		// Move the start back past the deadline and the submit grace.
		await runInDurableObject(ns.getByName(kruObjectName(userId)), async (_o, state) => {
			state.storage.sql.exec(`UPDATE kru_attempts SET started_at = ? WHERE id = ?`, Date.now() - 10 * 60_000, a.body.attemptId);
		});
		const late = { answers: Object.fromEntries(ids.map((id) => [id, right(id)])), flagged: [], current: 0 };
		expect((await client.put(`/api/kru/attempts/${a.body.attemptId}/state`, { state: late, ...page(a.body), seq: 2 })).body).toEqual({ error: "time_up" });
		const done = await client.post<KruResultResponse>(`/api/kru/attempts/${a.body.attemptId}/submit`, {
			answers: ids.map((id) => ({ questionId: id, choice: right(id) })),
			...page(a.body),
		});
		expect(done.body.attempt).toMatchObject({ correct: 1, answered: 1, usedSec: 60 });
	});

	it("scores a late submit again when a save landed after it read the saved answers", async () => {
		const { client, userId } = await signUp();
		const a = await client.post<KruOpenAttemptResponse>("/api/kru/sets/a-english-1/start", { timerOn: true, minutes: 1 });
		const ids = a.body.questions.map((q) => q.id);
		const one = { answers: { [ids[0]!]: right(ids[0]!) }, flagged: [], current: 0 };
		expect((await client.put(`/api/kru/attempts/${a.body.attemptId}/state`, { state: one, ...page(a.body), seq: 1 })).status).toBe(204);
		const stub = ns.getByName(kruObjectName(userId));
		const read = (await stub.kru("getAttempt", a.body.attemptId)) as { savedEpoch: number; savedSeq: number };
		// A slow save (sent in time) lands after the late submit read the saved answers.
		const two = { answers: { [ids[0]!]: right(ids[0]!), [ids[1]!]: right(ids[1]!) }, flagged: [], current: 1 };
		expect(await stub.kru("saveState", { id: a.body.attemptId, state: two, now: Date.now(), epoch: a.body.pageEpoch, seq: 2 })).toBe("saved");
		const finish = { id: a.body.attemptId, answers: [], partId: "a", usedSec: 60, now: Date.now(), pct: 0, epoch: a.body.pageEpoch };
		expect(await stub.kru("finishAttempt", { ...finish, fallback: { epoch: read.savedEpoch, seq: read.savedSeq } })).toBe("changed");
		// The route reads again and counts both answers.
		await runInDurableObject(stub, async (_o, state) => {
			state.storage.sql.exec(`UPDATE kru_attempts SET started_at = ? WHERE id = ?`, Date.now() - 10 * 60_000, a.body.attemptId);
		});
		const done = await client.post<KruResultResponse>(`/api/kru/attempts/${a.body.attemptId}/submit`, { answers: [], ...page(a.body) });
		expect(done.body.attempt).toMatchObject({ correct: 2, answered: 2 });
	});

	it("keeps a finished set's history row and results once the set leaves the catalog", async () => {
		const { client, userId } = await signUp();
		const a = await client.post<KruOpenAttemptResponse>("/api/kru/sets/a-english-1/start", {});
		const answers = a.body.questions.map((q) => ({ questionId: q.id, choice: right(q.id) }));
		expect((await client.post(`/api/kru/attempts/${a.body.attemptId}/submit`, { answers, epoch: a.body.pageEpoch, base: { epoch: 0, seq: 0 } })).status).toBe(200);
		// The set is renamed away (as if removed from the catalog in a later release).
		await runInDurableObject(ns.getByName(kruObjectName(userId)), async (_o, state) => {
			state.storage.sql.exec(`UPDATE kru_attempts SET ref_id = 'a-english-retired' WHERE id = ?`, a.body.attemptId);
		});
		const history = await client.get<KruHistoryResponse>("/api/kru/history?part=a");
		expect(history.body.passed).toEqual([expect.objectContaining({ setId: "a-english-retired", title: "ฝึกภาษาอังกฤษ ชุดที่ 1", questionCount: 10 })]);
		const result = await client.get<KruResultResponse>(`/api/kru/attempts/${a.body.attemptId}`);
		expect(result.status).toBe(200);
		expect(result.body.review).toHaveLength(10);
		// No new try of a set that is not in the catalog.
		expect((await client.post("/api/kru/sets/a-english-retired/start", {})).status).toBe(404);
	});

	it("rejects answers to questions outside the set", async () => {
		const { client } = await signUp();
		const a = await client.post<KruOpenAttemptResponse>("/api/kru/sets/a-english-1/start", { timerOn: false });
		expect(a.body.limitSec).toBeNull();
		const res = await client.post(`/api/kru/attempts/${a.body.attemptId}/submit`, { answers: [{ questionId: "kru-an-01", choice: 0 }] });
		expect(res.status).toBe(400);
	});

	it("blocks lessons and new sets after the trial, but keeps history", async () => {
		const { client, userId } = await signUp();
		const a = await client.post<KruOpenAttemptResponse>("/api/kru/sets/a-teacher-1/start", { timerOn: false });
		const ids = a.body.questions.map((q) => q.id);
		await client.post(`/api/kru/attempts/${a.body.attemptId}/submit`, { answers: ids.map((id) => ({ questionId: id, choice: right(id) })), ...page(a.body) });
		const open = await client.post<KruOpenAttemptResponse>("/api/kru/sets/a-english-1/start", { timerOn: false });
		// A lesson check recorded before the trial ended (its answer lost on the way).
		const lesson = await client.get<KruLessonResponse>("/api/kru/lessons/a-en-grammar");
		const submissionId = crypto.randomUUID();
		const checked = await client.post<KruQuizResponse>("/api/kru/lessons/a-en-grammar/quiz", {
			answers: lesson.body.quiz.map((q) => ({ questionId: q.id, choice: right(q.id) })),
			submissionId,
			quizRev: lesson.body.quizRev,
		});
		expect(checked.status).toBe(200);
		// The trial counts from joining (first profile save), not from when the account was made.
		await joinedDaysAgo(userId, 31);
		// An unfinished test can't be continued, saved or sent after the trial either.
		const openId = open.body.attemptId;
		expect((await client.post(`/api/kru/attempts/${openId}/open`, {})).body).toEqual({ error: "trial_ended" });
		// A plain read never opens an unfinished attempt.
		expect((await client.get(`/api/kru/attempts/${openId}`)).body).toEqual({ error: "open_required" });
		const state = { answers: {}, flagged: [], current: 0 };
		expect((await client.put(`/api/kru/attempts/${openId}/state`, { state, epoch: 0, seq: 1 })).body).toEqual({ error: "trial_ended" });
		expect((await client.post(`/api/kru/attempts/${openId}/submit`, { answers: [] })).body).toEqual({ error: "trial_ended" });
		expect((await client.post("/api/kru/sets/a-english-1/start", {})).body).toEqual({ error: "trial_ended" });
		expect((await client.post("/api/kru/lessons/a-en-grammar/quiz", { answers: [] , quizRev: REV })).body).toEqual({ error: "trial_ended" });
		// A retry of the check recorded before still gets its result.
		expect((await client.post("/api/kru/lessons/a-en-grammar/quiz", { answers: [], submissionId, quizRev: REV })).body).toEqual(checked.body);
		expect((await client.get<KruResultResponse>(`/api/kru/attempts/${a.body.attemptId}`)).body.status).toBe("finished");

		// The ก.พ. app's "reset progress" leaves ครูผู้ช่วย data alone: profile, history and the joining
		// date stay, so saving the profile again starts no new trial.
		expect((await client.post("/api/progress/reset", {})).status).toBeLessThan(300);
		const after = await client.get<KruMeResponse>("/api/kru/me");
		expect(after.body.profile?.nickname).toBe(BASIC_PROFILE.nickname);
		expect((await client.get<KruResultResponse>(`/api/kru/attempts/${a.body.attemptId}`)).body.status).toBe("finished");
		expect((await client.put("/api/kru/profile", { ...BASIC_PROFILE, expectUserId: userId })).status).toBe(200);
		expect((await client.get<KruMeResponse>("/api/kru/me")).body.trial.hasAccess).toBe(false);
		expect((await client.post("/api/kru/sets/a-english-1/start", {})).body).toEqual({ error: "trial_ended" });

		// An older Worker's reset (before ครูผู้ช่วย) deleted all storage of the ก.พ. object: the
		// ครูผู้ช่วย data lives in its own object, so it stays.
		await runInDurableObject(ns.getByName(userId), async (_o, state) => {
			await state.storage.deleteAll();
		});
		expect((await client.get<KruMeResponse>("/api/kru/me")).body.profile?.nickname).toBe(BASIC_PROFILE.nickname);
	});

	it("erases the ครูผู้ช่วย object of a learner deleted by a Worker that didn't know it", async () => {
		const { userId } = await signUp();
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM kru_learner WHERE user_id = ?").bind(userId).first("n")).toBe(1);
		// An older Worker (before ครูผู้ช่วย) deletes the user and erases only the ก.พ. object.
		await env.DB.batch([env.DB.prepare("DELETE FROM session WHERE user_id = ?").bind(userId), env.DB.prepare("DELETE FROM account WHERE user_id = ?").bind(userId), env.DB.prepare("DELETE FROM user WHERE id = ?").bind(userId)]);
		await finishPurges(env.DB, ns);
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM kru_learner WHERE user_id = ?").bind(userId).first("n")).toBe(0);
		await runInDurableObject(ns.getByName(kruObjectName(userId)), async (_o, state) => {
			expect(state.storage.sql.exec(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'kru\\_%' ESCAPE '\\'`).toArray()).toEqual([]);
		});
	});

	it("an orphan whose erase keeps failing waits, so the rows behind it are reached", async () => {
		const ids = Array.from({ length: 3 }, (_, i) => `kru-orphan-${crypto.randomUUID()}-${i}`);
		// Older than any other test's rows; no user row (already deleted).
		await env.DB.batch(ids.map((id, i) => env.DB.prepare("INSERT INTO kru_learner (user_id, added_at) VALUES (?, ?)").bind(id, 1 + i)));
		const failingId = ids[0]!;
		const failing = {
			getByName: (name: string) =>
				name === kruObjectName(failingId) ? ({ eraseDeleted: () => Promise.reject(new Error("unavailable")) } as never) : ns.getByName(name),
		} as unknown as DurableObjectNamespace<UserProgress>;
		const now = Date.now();
		// A batch of one: the failing row is tried first, then waits; the next run reaches the others.
		expect(await eraseOrphanKru(env.DB, failing, { limit: 1, failed: new Set(), now })).toEqual({ erased: 0, failed: 1 });
		expect(await eraseOrphanKru(env.DB, failing, { limit: 1, failed: new Set(), now })).toEqual({ erased: 1, failed: 0 });
		expect(await eraseOrphanKru(env.DB, failing, { limit: 1, failed: new Set(), now })).toEqual({ erased: 1, failed: 0 });
		const left = await env.DB.prepare("SELECT user_id, retry_at FROM kru_learner WHERE user_id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(ids)).all();
		expect(left.results).toEqual([{ user_id: failingId, retry_at: now + ORPHAN_RETRY_MS }]);
		// Once its wait is over it is tried again (and erased when the object answers).
		expect(await eraseOrphanKru(env.DB, ns, { limit: 1, failed: new Set(), now: now + ORPHAN_RETRY_MS })).toEqual({ erased: 1, failed: 0 });
	});

	it("account deletion erases the ครูผู้ช่วย object too", async () => {
		const { client, userId } = await signUp();
		const res = await client.post("/api/account/delete", { confirm: "ลบ", userId, requestId: crypto.randomUUID() });
		expect(res.status, JSON.stringify(res.body)).toBe(200);
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM kru_learner WHERE user_id = ?").bind(userId).first("n")).toBe(0);
		await runInDurableObject(ns.getByName(kruObjectName(userId)), async (_o, state) => {
			const tables = state.storage.sql.exec(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'kru\\_%' ESCAPE '\\'`).toArray();
			expect(tables).toEqual([]);
		});
	});
});

describe("kru account guard", () => {
	it("refuses a read sent for another learner or with no session: Home's early calls never show someone else's data", async () => {
		const { client, userId } = await signUp();
		for (const path of ["/api/kru/analysis", "/api/kru/calendar"]) {
			// A device that last showed another learner starts the call for them: refused, no data.
			const other = await client.get(path, { headers: { "x-kru-user": "someone-else" } });
			expect(other.status, path).toBe(409);
			expect(other.body).toEqual({ error: "account_changed" });
			// The right learner is served.
			expect((await client.get(path, { headers: { "x-kru-user": userId } })).status, path).toBe(200);
			// Signed out: nothing, whoever the device remembers.
			const out = await new Client().get(path, { headers: { "x-kru-user": userId } });
			expect(out.status, path).toBe(401);
		}
	});

	it("refuses a write sent for another learner (X-Kru-User)", async () => {
		const { client, userId } = await signUp();
		const mark = { day: "2027-01-02", type: "todo", note: "x", repeat: "none" };
		expect((await client.post("/api/kru/calendar", mark, { headers: { "x-kru-user": "someone-else" } })).body).toEqual({ error: "account_changed" });
		expect((await client.post("/api/kru/lessons/a-en-grammar/quiz", { answers: [] , quizRev: REV }, { headers: { "x-kru-user": "someone-else" } })).status).toBe(409);
		expect((await client.post("/api/kru/calendar", mark, { headers: { "x-kru-user": userId } })).status).toBe(201);
	});

	it("adds a calendar mark once when a lost answer is retried with the same id", async () => {
		const { client } = await signUp();
		const clientId = crypto.randomUUID();
		const mark = { day: "2027-01-03", type: "todo", note: "once", repeat: "none", clientId };
		const first = await client.post<{ mark: { id: string } }>("/api/kru/calendar", mark);
		const again = await client.post<{ mark: { id: string } }>("/api/kru/calendar", mark);
		expect(again.body.mark.id).toBe(first.body.mark.id);
		const cal = await client.get<{ marks: { note?: string }[] }>("/api/kru/calendar");
		expect(cal.body.marks.filter((m) => m.note === "once")).toHaveLength(1);
	});
});

describe("kru rate limit", () => {
	// The limiter's windows are aligned to the clock: each scenario runs inside one window (and again,
	// with a fresh learner, if it crossed a boundary).
	it("caps quiz checks, set starts and submits per learner", async () => {
		await inOneRateLimitWindow(60, async () => {
			const { client } = await signUp();
			// An attempt opened before the count runs out, to check that its submit is refused too.
			const open = await client.post<KruOpenAttemptResponse>("/api/kru/sets/a-english-1/start", { timerOn: false });
			let ok = 0;
			let status = 200;
			for (let i = 0; i < 61 && status === 200; i++) {
				status = (await client.post("/api/kru/lessons/a-en-grammar/quiz", { answers: [] , quizRev: REV })).status;
				if (status === 200) ok++;
			}
			// 60 a minute, the start included.
			expect(ok).toBe(59);
			expect(status).toBe(429);
			expect((await client.post("/api/kru/sets/a-english-1/start", {})).body).toEqual({ error: "too_many_requests" });
			expect((await client.post(`/api/kru/attempts/${open.body.attemptId}/submit`, { answers: [], epoch: 0, base: { epoch: 0, seq: 0 } })).body).toEqual({
				error: "too_many_requests",
			});
			// Another learner has their own count.
			const other = await signUp();
			expect((await other.client.post("/api/kru/lessons/a-en-grammar/quiz", { answers: [] , quizRev: REV })).status).toBe(200);
		});
	});

	it("caps saves per learner on their own count", async () => {
		await inOneRateLimitWindow(60, async () => {
			const { client } = await signUp();
			let ok = 0;
			let status = 204;
			for (let i = 0; i < 61 && status < 300; i++) {
				status = (await client.put("/api/kru/lessons/a-en-grammar/reading", { seen: [] })).status;
				if (status < 300) ok++;
			}
			// 60 a minute: the profile save of register step 1 counted as one.
			expect(ok).toBe(59);
			expect(status).toBe(429);
			expect((await client.post("/api/kru/calendar", {})).body).toEqual({ error: "too_many_requests" });
			// Quiz checks are counted apart.
			expect((await client.post("/api/kru/lessons/a-en-grammar/quiz", { answers: [] , quizRev: REV })).status).toBe(200);
		});
	});
});

describe("kru calendar", () => {
	it("shows no sample exam dates until the admin confirms an official one, then pre-fills it and a plan", async () => {
		const { client } = await signUp();
		const cal = await client.get<KruCalendarResponse>("/api/kru/calendar");
		expect(cal.status).toBe(200);
		expect(cal.body.marks.some((m) => m.source === "official")).toBe(false);
		expect(cal.body.countdown).toBeNull();
		await saveSetting((env as unknown as Env).DB, "official-dates", [
			{ id: "t-exam", type: "exam", day: "2099-03-15", note: "วันสอบจริง", confirmed: true },
			{ id: "t-draft", type: "apply", day: "2099-01-05", note: "ร่าง", confirmed: false },
		]);
		const cal2 = await client.get<KruCalendarResponse>("/api/kru/calendar");
		expect(cal2.body.marks.filter((m) => m.source === "official").map((m) => m.id)).toEqual(["t-exam"]);
		expect(cal2.body.officialConfirmed).toBe(true);
		forgetSettings();

		const bad = await client.post("/api/kru/calendar", { day: "2027-01-02", type: "study", lessonId: "nope" });
		expect(bad.status).toBe(400);
		const add = await client.post("/api/kru/calendar", { day: "2027-01-02", type: "todo", note: "ซื้อปากกา", time: "09:30", repeat: "none" });
		expect(add.status).toBe(201);
		const id = add.body.mark.id;
		const edit = await client.put(`/api/kru/calendar/${id}`, { day: "2027-01-03", type: "practice", setId: "a-english-1", repeat: "weekly" });
		expect(edit.body.mark).toMatchObject({ day: "2027-01-03", type: "practice", setId: "a-english-1", repeat: "weekly", source: "user" });
		expect(edit.body.mark.note).toBeUndefined();
		const list = await client.get<KruCalendarResponse>("/api/kru/calendar");
		expect(list.body.marks.filter((m) => m.source === "user")).toHaveLength(1);
		expect((await client.request("DELETE", `/api/kru/calendar/${id}`)).status).toBe(204);
		expect((await client.request("DELETE", `/api/kru/calendar/${id}`)).status).toBe(404);
	});
});

describe("kru data download", () => {
	it("includes the ครูผู้ช่วย data without the answer key", async () => {
		const { client, userId } = await signUp();
		const profile = {
			expectUserId: userId,
			nickname: "มายด์",
			fullName: "",
			birthday: "2000-02-14",
			avatar: { id: "bee", color: "#F6B23E" },
			notebook: { goal: "ติดครู", why: "", affirmation: "" },
		};
		await client.put("/api/kru/profile", profile);
		await client.post("/api/kru/calendar", { day: "2027-01-02", type: "todo", note: "ซื้อปากกา", repeat: "none" });
		const a = await client.post<KruOpenAttemptResponse>("/api/kru/sets/a-english-1/start", { timerOn: false });
		await client.post(`/api/kru/attempts/${a.body.attemptId}/submit`, {
			answers: a.body.questions.map((q) => ({ questionId: q.id, choice: right(q.id) })),
			...page(a.body),
		});
		const res = await client.get<DataExport>(`/api/account/export?userId=${userId}`);
		expect(res.status).toBe(200);
		const kru = res.body.kru!;
		expect(kru.profile?.notebook.goal).toBe("ติดครู");
		expect(kru.enrolledAt).toMatch(/^\d{4}-/);
		expect(kru.calendar.map((m) => m.note)).toEqual(["ซื้อปากกา"]);
		expect(kru.attempts[0]).toMatchObject({ refId: "a-english-1", correct: 10, pct: 100 });
		noAnswers(kru);
	});
});

describe("audit hardening regressions", () => {
	it("validates full and partial profile before claiming a username in D1", async () => {
		const { client, userId } = await signUp();
		const badHandle = `badclaim_${userId.slice(0, 6)}`;
		// Invalid nickname on full save must fail with 400 without claiming the handle.
		const badFull = await client.put("/api/kru/profile", {
			expectUserId: userId,
			nickname: "",
			username: badHandle,
			fullName: "",
			birthday: null,
			avatar: { id: "bee", color: "#F6B23E" },
			notebook: { goal: "", why: "", affirmation: "" },
		});
		expect(badFull.status).toBe(400);
		expect(
			await (env as unknown as Env).DB.prepare("SELECT user_id FROM kru_username WHERE handle = ?").bind(badHandle).first(),
		).toBeNull();

		// Valid full save claims initial username.
		const initHandle = `init_${userId.slice(0, 6).toLowerCase()}`;
		const ok = await client.put("/api/kru/profile", {
			expectUserId: userId,
			nickname: "มายด์",
			username: `init_${userId.slice(0, 6)}`,
			fullName: "",
			birthday: null,
			avatar: { id: "bee", color: "#F6B23E" },
			notebook: { goal: "", why: "", affirmation: "" },
		});
		expect(ok.status).toBe(200);

		// Invalid birthday on partial patch must NOT overwrite the existing username in D1.
		const newHandle = `newclaim_${userId.slice(0, 6).toLowerCase()}`;
		const badPartial = await client.put("/api/kru/profile", {
			expectUserId: userId,
			partial: true,
			username: newHandle,
			birthday: "2099-01-01",
		});
		expect(badPartial.status).toBe(400);
		expect(
			await (env as unknown as Env).DB.prepare("SELECT user_id FROM kru_username WHERE handle = ?").bind(newHandle).first(),
		).toBeNull();
		expect(
			await (env as unknown as Env).DB.prepare("SELECT handle FROM kru_username WHERE user_id = ?").bind(userId).first<{ handle: string }>(),
		).toEqual({ handle: initHandle });
	});

	it("handles missing question IDs in attempts without returning 500", async () => {
		const { client, userId } = await signUp();
		await client.put("/api/kru/profile", {
			expectUserId: userId,
			nickname: "มายด์",
			fullName: "",
			birthday: null,
			avatar: { id: "bee", color: "#F6B23E" },
			notebook: { goal: "", why: "", affirmation: "" },
		});
		const start = await client.post<KruOpenAttemptResponse>("/api/kru/sets/a-english-1/start", { timerOn: false });
		expect(start.status).toBe(201);
		const stub = (exports.UserProgress as unknown as DurableObjectNamespace<import("../src/progress-do").UserProgress>).getByName(
			`kru:${userId}`,
		);
		// Insert a bogus question_id on a legacy unpinned attempt (questions = NULL) to simulate a removed question.
		const ghostId = crypto.randomUUID();
		await (stub as unknown as { kru(op: string, input: unknown): Promise<unknown> }).kru("startAttempt", {
			id: ghostId,
			kind: "set",
			refId: "a-english-1",
			partId: "a",
			questionIds: ["missing-question-id"],
			limitSec: null,
			now: Date.now(),
		});
		const stateRes = await client.put(`/api/kru/attempts/${ghostId}/state`, {
			state: { answers: { "missing-question-id": 0 }, flagged: [], current: 0, at: { a: {}, f: {} } },
		});
		expect(stateRes.status).toBe(400);
		const submitRes = await client.post(`/api/kru/attempts/${ghostId}/submit`, {
			answers: [{ questionId: "missing-question-id", choice: 0 }],
		});
		expect(submitRes.status).toBe(400);
		const openRes = await client.post(`/api/kru/attempts/${ghostId}/open`, {});
		expect(openRes.status).toBe(200);
		expect((openRes.body as KruOpenAttemptResponse).questions).toEqual([]);
	});

	it("keeps kru DO free of OCSC tables, validates autosaves in 1 RPC, exports kru_days, prunes old question payloads, releases cleared usernames, and serves weak ETags + flashcardCount", async () => {
		const { client, userId } = await signUp();
		const stub = ns.getByName(kruObjectName(userId));

		// kru:<id> DO never initializes unused OCSC tables (meta, attempts, days, totals).
		const ocscTables = await runInDurableObject(stub, (_o, state) =>
			state.storage.sql
				.exec<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('meta', 'attempts', 'days', 'totals')`)
				.toArray(),
		);
		expect(ocscTables).toEqual([]);

		// WSEC-27: setting then clearing username deletes kru_username row (both partial and full saves).
		const handle = `clr_${crypto.randomUUID().slice(0, 8)}`;
		expect((await client.put("/api/kru/profile", { expectUserId: userId, partial: true, username: handle })).status).toBe(200);
		expect(await env.DB.prepare("SELECT handle FROM kru_username WHERE user_id = ?").bind(userId).first("handle")).toBe(handle);
		expect((await client.put("/api/kru/profile", { expectUserId: userId, partial: true, username: "" })).status).toBe(200);
		expect(await env.DB.prepare("SELECT handle FROM kru_username WHERE user_id = ?").bind(userId).first("handle")).toBeNull();
		const handle2 = `clr2_${crypto.randomUUID().slice(0, 7)}`;
		expect((await client.put("/api/kru/profile", { ...BASIC_PROFILE, expectUserId: userId, username: handle2 })).status).toBe(200);
		expect(await env.DB.prepare("SELECT handle FROM kru_username WHERE user_id = ?").bind(userId).first("handle")).toBe(handle2);
		expect((await client.put("/api/kru/profile", { ...BASIC_PROFILE, expectUserId: userId, username: "" })).status).toBe(200);
		expect(await env.DB.prepare("SELECT handle FROM kru_username WHERE user_id = ?").bind(userId).first("handle")).toBeNull();

		// Weak ETag + If-None-Match -> 304 on /catalog, /sets, /flashcards.
		for (const path of ["/api/kru/catalog", "/api/kru/sets", "/api/kru/flashcards"]) {
			const first = await client.get(path);
			expect(first.status).toBe(200);
			const etag = first.headers.get("etag");
			expect(etag).toMatch(/^W\/".+"$/);
			const second = await client.get(path, { headers: { "If-None-Match": etag! } });
			expect(second.status).toBe(304);
		}

		// Lesson detail includes flashcardCount.
		const lesson = await client.get<KruLessonResponse & { flashcardCount?: number }>("/api/kru/lessons/a-en-grammar");
		expect(lesson.status).toBe(200);
		expect(typeof lesson.body.flashcardCount).toBe("number");

		// Start set -> saveStateValidated stores valid answer & rejects out-of-range choice; submit stores result in kru_attempt_payload.
		const start = await client.post<KruOpenAttemptResponse>("/api/kru/sets/a-english-1/start", { timerOn: false });
		expect(start.status).toBe(201);
		const q0 = start.body.questions[0]!;
		const badChoice = await client.put(`/api/kru/attempts/${start.body.attemptId}/state`, {
			state: { answers: { [q0.id]: 99 }, flagged: [], current: 0 },
			epoch: start.body.pageEpoch,
			seq: 1,
			base: { epoch: start.body.savedEpoch, seq: start.body.savedSeq },
		});
		expect(badChoice.status).toBe(400);
		const goodSave = await client.put(`/api/kru/attempts/${start.body.attemptId}/state`, {
			state: { answers: { [q0.id]: 0 }, flagged: [], current: 0 },
			epoch: start.body.pageEpoch,
			seq: 1,
			base: { epoch: start.body.savedEpoch, seq: start.body.savedSeq },
		});
		expect(goodSave.status).toBe(204);
		const submit = await client.post<KruResultResponse>(`/api/kru/attempts/${start.body.attemptId}/submit`, {
			answers: start.body.questions.map((q) => ({ questionId: q.id, choice: right(q.id) })),
			...page(start.body),
		});
		expect(submit.status).toBe(200);

		// WSEC-16: exportKru() includes days (kru_days).
		const exported = (await stub.exportKru()) as { days?: { day: string; questions: number; sets: number }[] } | null;
		expect(exported?.days).toHaveLength(1);
		expect(exported?.days?.[0]?.sets).toBe(1);

		// WSEC-19: finishing >30 attempts prunes question snapshots older than newest 30 while preserving result & open attempts.
		const openId = crypto.randomUUID();
		await stub.kru("startAttempt", {
			id: openId,
			kind: "set",
			refId: "a-english-1",
			partId: "a",
			questionIds: ["q1"],
			questions: [{ id: "q1", subjectId: "a-english", topicId: "a-en-grammar", prompt: "p", choices: ["a", "b"], answerIndex: 0, explanation: "e" }],
			limitSec: null,
			now: 1,
		});
		const sampleQ = [{ id: "q1", subjectId: "a-english", topicId: "a-en-grammar", prompt: "p", choices: ["a", "b"], answerIndex: 0, explanation: "e" }];
		const finishedIds: string[] = [];
		for (let i = 0; i < 32; i++) {
			const id = crypto.randomUUID();
			finishedIds.push(id);
			await stub.kru("startAttempt", { id, kind: "quiz", refId: "a-en-grammar", partId: "a", questionIds: ["q1"], questions: sampleQ, limitSec: null, now: 10 + i });
			await stub.kru("finishAttempt", {
				id,
				answers: [{ questionId: "q1", partId: "a", subjectId: "a-english", topicId: "a-en-grammar", choice: 0, correct: true }],
				partId: "a",
				usedSec: 1,
				now: 100 + i,
				pct: 100,
			});
		}
		const payloadCheck = await runInDurableObject(stub, (_o, state) => {
			const rows = state.storage.sql
				.exec<{ attempt_id: string; has_q: number; has_r: number }>(
					`SELECT attempt_id, (questions IS NOT NULL) AS has_q, (result IS NOT NULL) AS has_r FROM kru_attempt_payload`,
				)
				.toArray();
			return new Map(rows.map((r) => [r.attempt_id, r]));
		});
		expect(payloadCheck.get(openId)?.has_q).toBe(1);
		expect(payloadCheck.get(finishedIds[0]!)?.has_q).toBe(0);
		expect(payloadCheck.get(finishedIds[0]!)?.has_r).toBe(1);
		expect(payloadCheck.get(finishedIds[31]!)?.has_q).toBe(1);
		expect(payloadCheck.get(finishedIds[31]!)?.has_r).toBe(1);

		// Verify kru_question_blobs stores { v: 1, refs } deduplicated to 1 blob for identical sampleQ
		// (10 existing blobs from the finished a-english-1 attempt earlier in this test + 1 for sampleQ = 11).
		const blobStats = await runInDurableObject(stub, (_o, state) => {
			const payloadRow = state.storage.sql
				.exec<{ questions: string }>(`SELECT questions FROM kru_attempt_payload WHERE attempt_id = ?`, openId)
				.toArray()[0];
			const blobs = state.storage.sql.exec<{ hash: string; body: string }>(`SELECT hash, body FROM kru_question_blobs`).toArray();
			return { raw: payloadRow?.questions ?? "", count: blobs.length };
		});
		const parsedRef = JSON.parse(blobStats.raw) as { v: number; refs: string[] };
		expect(parsedRef.v).toBe(1);
		expect(parsedRef.refs).toHaveLength(1);
		expect(blobStats.count).toBe(11);

		// Unique question on an older attempt is GC'd once pruned beyond FINISHED_QUESTION_PAYLOAD_KEEP (30).
		const oldUniqueId = crypto.randomUUID();
		await stub.kru("startAttempt", {
			id: oldUniqueId,
			kind: "quiz",
			refId: "a-en-grammar",
			partId: "a",
			questionIds: ["q-unique-old"],
			questions: [{ id: "q-unique-old", subjectId: "a-english", topicId: "a-en-grammar", prompt: "unique-old", choices: ["a", "b"], answerIndex: 1, explanation: "e" }],
			limitSec: null,
			now: 5,
		});
		await stub.kru("finishAttempt", {
			id: oldUniqueId,
			answers: [{ questionId: "q-unique-old", partId: "a", subjectId: "a-english", topicId: "a-en-grammar", choice: 1, correct: true }],
			partId: "a",
			usedSec: 1,
			now: 50,
			pct: 100,
		});
		const afterUniquePruned = await runInDurableObject(stub, (_o, state) =>
			state.storage.sql.exec<{ hash: string }>(`SELECT hash FROM kru_question_blobs`).toArray(),
		);
		expect(afterUniquePruned).toHaveLength(11);

		// Discarding an open attempt with a unique blob GCs that blob immediately.
		const discardOpen = (await stub.kru("startSet", {
			id: crypto.randomUUID(),
			refId: "a-english-1",
			partId: "a",
			questionIds: ["q-discard"],
			questions: [{ id: "q-discard", subjectId: "a-english", topicId: "a-en-grammar", prompt: "discard", choices: ["a", "b"], answerIndex: 0, explanation: "e" }],
			limitSec: null,
			now: 200,
			discardId: openId,
		})) as { attempt: { id: string } };
		await stub.kru("startSet", {
			id: crypto.randomUUID(),
			refId: "a-english-1",
			partId: "a",
			questionIds: ["q1"],
			questions: sampleQ,
			limitSec: null,
			now: 201,
			discardId: discardOpen.attempt.id,
		});
		const afterDiscard = await runInDurableObject(stub, (_o, state) =>
			state.storage.sql.exec<{ hash: string }>(`SELECT hash FROM kru_question_blobs`).toArray(),
		);
		expect(afterDiscard).toHaveLength(11);

		// Legacy inline JSON array payloads remain readable transparently by getAttempt & saveStateValidated.
		const legacyId = crypto.randomUUID();
		await runInDurableObject(stub, (_o, state) => {
			state.storage.sql.exec(
				`INSERT INTO kru_attempts (id, kind, ref_id, part_id, started_at, total, question_ids, page_epoch) VALUES (?, 'set', 'a-english-legacy', 'a', 1, 1, '["q-leg"]', 0)`,
				legacyId,
			);
			state.storage.sql.exec(
				`INSERT INTO kru_attempt_payload (attempt_id, questions, result) VALUES (?, ?, NULL)`,
				legacyId,
				JSON.stringify([{ id: "q-leg", subjectId: "a-english", topicId: "a-en-grammar", prompt: "leg", choices: ["x", "y"], answerIndex: 0, explanation: "e" }]),
			);
		});
		const legacyAttempt = (await stub.kru("getAttempt", legacyId)) as { questions: { id: string }[] | null } | null;
		expect(legacyAttempt?.questions?.[0]?.id).toBe("q-leg");
		const legacySaved = await stub.kru("saveStateValidated", {
			id: legacyId,
			state: { answers: { "q-leg": 1 }, flagged: [], current: 0 },
			now: 10,
			hasAccess: true,
			isPaid: true,
		});
		expect(legacySaved).toBe("saved");
	});
});
