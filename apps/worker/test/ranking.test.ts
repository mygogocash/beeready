import {
	type AttemptRequest,
	type DataExport,
	type DisplayNameResponse,
	type Profile,
	RANKING_DAILY_XP_CAP,
	type RankingResponse,
	WEEK_MS,
	bangkokDay,
	RANKING_SETTLE_MS,
	nicknameFor,
	previousWeekId,
	weekFinal,
	weekIdOf,
	weekRange,
} from "@beeready/shared";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { env, exports } from "cloudflare:workers";

import { moveProgress } from "../src/auth";
import { rankingBody, scoreRequest } from "../src/index";
import type { UserProgress } from "../src/progress-do";
import { DISPLAY_NAME_CHANGES_PER_DAY } from "../src/progress-do";
import { type FakeGoogle, createFakeGoogle, mockGoogleCerts, signGoogleIdToken } from "./google";
import { Client, ORIGIN, answersFor, attempt, leaderboard, mock1Pack, signInGuest, unit, userProgress, validProfile } from "./helpers";

const DAY_MS = 86_400_000;
const U1 = unit("ana-u1").questionIds;
const MOCK_IDS = mock1Pack.questions.map((q) => q.id);
/** A perfect ana-u1 lesson: 5 x 10 XP + 10 for a perfect set. */
const LESSON_XP = 60;
/** A perfect mock exam: 30 x 5 XP. */
const MOCK_XP = 150;

const perfectLesson = (extra: Partial<AttemptRequest> = {}) => attempt("lesson", "ana-u1", answersFor(U1), extra);
const perfectMock = () => attempt("mock", "mock-1", answersFor(MOCK_IDS));

async function ranking(client: Client, week: "current" | "previous" = "current") {
	const res = await client.get<RankingResponse>(`/api/ranking?week=${week}`);
	expect(res.status, JSON.stringify(res.body)).toBe(200);
	return res;
}

async function myBoard(client: Client) {
	return (await ranking(client)).body.me;
}

/** A Wednesday 10:00 Bangkok in a week no other test touches. */
function quietWednesday(week: string): number {
	return weekRange(week).start + 2 * DAY_MS + 10 * 3_600_000;
}

/** Records a set for a user at a fixed server time (RPC, as the Worker does), and checks it was taken. */
async function recordAt(userId: string, req: AttemptRequest, at: number) {
	const scored = scoreRequest(req, at);
	if ("error" in scored) throw new Error(scored.error);
	expect(await userProgress(userId).recordAttempt(userId, scored.attempt, at)).not.toHaveProperty("error");
}

/** The error message a Durable Object call rejects with ("resolved" if it does not). */
async function rejection(call: PromiseLike<unknown>): Promise<string> {
	try {
		await call;
		return "resolved";
	} catch (e) {
		return e instanceof Error ? e.message : String(e);
	}
}

/** The user's ranked XP per Bangkok day, as their own ledger has it. */
async function rankDays(userId: string) {
	return runInDurableObject(userProgress(userId), (_instance, state) =>
		state.storage.sql.exec<{ day: string; xp: number }>(`SELECT day, xp FROM rank_days ORDER BY day`).toArray().map((d) => ({ ...d })),
	);
}

/** Makes a week's board fail every call (bound to another week), or work again. */
async function breakBoard(week: string, broken: boolean) {
	await runInDurableObject(leaderboard(week), (_instance, state) => {
		state.storage.sql.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
		state.storage.sql.exec(
			`INSERT INTO meta (key, value) VALUES ('week', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
			broken ? "2031-W01" : week,
		);
	});
}

/** The asking user's place on a week's board, read from the object (after sending their queue). */
async function standingOf(userId: string, week: string) {
	await userProgress(userId).flushRanking();
	return leaderboard(week).standings(week, userId);
}

describe("GET /api/ranking", () => {
	it("needs a session and a known week", async () => {
		expect((await new Client().get("/api/ranking")).status).toBe(401);
		const guest = await signInGuest();
		expect((await guest.get("/api/ranking")).status).toBe(200);
		expect((await guest.get("/api/ranking?week=next")).status).toBe(400);
		expect((await guest.get("/api/ranking?week=2026-W50")).status).toBe(400);
	});

	it("shows a new learner with no place yet, the week, the time left and short private caching", async () => {
		const guest = await signInGuest();
		const before = Date.now();
		const res = await ranking(guest);
		const { id: userId } = await guest.me();
		const week = weekIdOf(before);
		const range = weekRange(week);
		expect(Object.keys(res.body).sort()).toEqual(["dailyCap", "me", "msLeft", "players", "top", "week"]);
		expect(res.body.week).toEqual({ id: week, startsAt: range.start, endsAt: range.end, final: false });
		expect(res.body.msLeft).toBeGreaterThan(0);
		expect(res.body.msLeft).toBeLessThanOrEqual(range.end - before);
		expect(res.body.msLeft).toBeLessThanOrEqual(WEEK_MS);
		expect(res.body.dailyCap).toBe(RANKING_DAILY_XP_CAP);
		expect(res.body.me).toEqual({ rank: null, xp: 0, name: nicknameFor(userId), inTop: false });
		expect(res.body.top.some((r) => r.me)).toBe(false);
		expect(res.headers.get("cache-control")).toBe("private, max-age=30");
		expect(res.headers.get("vary")).toMatch(/cookie/i);
	});

	it("puts you on this week's board as soon as a lesson is accepted", async () => {
		const guest = await signInGuest();
		const { id: userId } = await guest.me();
		await guest.record(perfectLesson());

		const { body } = await ranking(guest);
		expect(body.me).toEqual({ rank: expect.any(Number), xp: LESSON_XP, name: nicknameFor(userId), inTop: true });
		const mine = body.top.filter((r) => r.me);
		expect(mine).toEqual([{ rank: body.me.rank, name: nicknameFor(userId), xp: LESSON_XP, me: true }]);
		expect(body.players).toBeGreaterThanOrEqual(1);
		// Rows: rank, name, XP and the "me" flag only; ranks 1..n in XP order.
		body.top.forEach((row, i) => {
			expect(Object.keys(row).sort()).toEqual(["me", "name", "rank", "xp"]);
			expect(row.rank).toBe(i + 1);
			if (i > 0) expect(row.xp).toBeLessThanOrEqual(body.top[i - 1]!.xp);
		});
		expect(body.top.length).toBeLessThanOrEqual(50);
	});

	it("shows the previous week", async () => {
		const guest = await signInGuest(); // a new learner: no XP in any week
		const before = Date.now();
		const res = await ranking(guest, "previous");
		const after = Date.now();
		// The route reads the clock between `before` and `after` (they differ only across Monday 00:00).
		const week = res.body.week.id;
		expect([previousWeekId(weekIdOf(before)), previousWeekId(weekIdOf(after))]).toContain(week);
		expect(res.body.week).toMatchObject({ startsAt: weekRange(week).start, endsAt: weekRange(week).end });
		expect(res.body.msLeft).toBe(0);
		expect(res.body.me).toMatchObject({ rank: null, xp: 0, inTop: false });
		// Final from Monday 01:00 Bangkok; the fixed-clock test below checks both sides.
		if (weekFinal(week, before) === weekFinal(week, after)) expect(res.body.week.final).toBe(weekFinal(week, before));
	});

	it("marks a week final, and caches it longer, only once it has settled", () => {
		const week = "2026-W50";
		const settles = weekRange(week).end + RANKING_SETTLE_MS;
		const standings = { players: 0, top: [], me: null };
		const settling = rankingBody(week, settles - 1, standings, "ผึ้งขยัน 1234");
		expect(settling.body.week.final).toBe(false);
		expect(settling.body.msLeft).toBe(0);
		expect(settling.headers["Cache-Control"]).toBe("private, max-age=30");
		const settled = rankingBody(week, settles, standings, "ผึ้งขยัน 1234");
		expect(settled.body.week.final).toBe(true);
		expect(settled.headers["Cache-Control"]).toBe("private, max-age=300");
		expect(rankingBody(week, weekRange(week).end - 60_000, standings, "x").body).toMatchObject({ msLeft: 60_000, week: { final: false } });
	});

	it("sends the caller's queued XP before reading the current week", async () => {
		const guest = await signInGuest();
		const { id: userId } = await guest.me();
		await userProgress(userId).saveProfile(userId, validProfile as Profile);
		const week = weekIdOf(Date.now());
		await runInDurableObject(userProgress(userId), (_instance, state) => {
			state.storage.sql.exec(`INSERT INTO rank_outbox (id, week, xp, at) VALUES ('queued-prev', ?, 15, ?)`, week, Date.now());
		});
		await ranking(guest, "current");
		const queued = await runInDurableObject(userProgress(userId), (_instance, state) =>
			state.storage.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM rank_outbox`).one().n,
		);
		expect(queued).toBe(0);
		expect((await leaderboard(week).standings(week, userId)).me).toMatchObject({ xp: 15 });
	});
});

describe("privacy", () => {
	let google: FakeGoogle;
	beforeAll(async () => {
		google = await createFakeGoogle();
	});
	beforeEach(() => {
		mockGoogleCerts([google.publicJwk]);
	});
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("never sends user IDs, emails or Google names, only the board name", async () => {
		const who = { sub: "1000privacy", email: "somchai.private@example.com", name: "Somchai Realname" };
		const learner = await signInGuest();
		const signIn = await learner.post("/api/auth/sign-in/social", {
			provider: "google",
			idToken: { token: await signGoogleIdToken(google, who) },
		});
		expect(signIn.status, JSON.stringify(signIn.body)).toBe(200);
		const googleId: string = signIn.body.user.id;
		await learner.record(perfectLesson());
		const other = await signInGuest();
		const otherId = (await other.me()).id;
		await other.record(perfectLesson());

		for (const viewer of [learner, other]) {
			for (const week of ["current", "previous"] as const) {
				const res = await viewer.get(`/api/ranking?week=${week}`);
				const text = JSON.stringify(res.body);
				for (const secret of [googleId, otherId, who.email, who.name, "Somchai", "@"]) expect(text).not.toContain(secret);
			}
		}
		const { body } = await ranking(other);
		expect(body.top.find((r) => r.name === nicknameFor(googleId))).toMatchObject({ xp: LESSON_XP, me: false });
		expect((await ranking(learner)).body.me).toMatchObject({ name: nicknameFor(googleId), xp: LESSON_XP });
	});
});

describe("XP deltas are idempotent by attempt ID", () => {
	it("a resent attempt adds nothing", async () => {
		const guest = await signInGuest();
		const set = perfectLesson();
		await guest.record(set);
		const again = await guest.post("/api/attempts", set);
		expect(again.status).toBe(200);
		expect(again.body.duplicate).toBe(true);
		expect(await myBoard(guest)).toMatchObject({ xp: LESSON_XP });
	});

	it("the board ignores a delta it already applied, also after a lost reply", async () => {
		const week = "2031-W05";
		const board = leaderboard(week);
		const delta = { id: "attempt-1", userId: "user-idem", name: "ผึ้งทดสอบ", xp: 40, at: 1 };
		expect(await board.addXp(week, delta)).toEqual({ applied: true });
		expect(await board.addXp(week, delta)).toEqual({ applied: false });
		expect(await board.addXp(week, { ...delta, xp: 999 })).toEqual({ applied: false });
		expect((await board.standings(week, "user-idem")).me).toEqual({ rank: 1, xp: 40, name: "ผึ้งทดสอบ" });

		// The progress object sent a delta but lost the reply, so it is still queued: sending it again adds nothing.
		const guest = await signInGuest();
		const { id: userId } = await guest.me();
		await guest.record(perfectLesson());
		const now = weekIdOf(Date.now());
		const sent = await standingOf(userId, now);
		await runInDurableObject(userProgress(userId), (_instance, state) => {
			const row = { id: "lost-reply", week: now, xp: 30, at: Date.now() };
			state.storage.sql.exec(`INSERT INTO rank_outbox (id, week, xp, at) VALUES (?, ?, ?, ?)`, row.id, row.week, row.xp, row.at);
		});
		await userProgress(userId).flushRanking();
		await runInDurableObject(userProgress(userId), (_instance, state) => {
			state.storage.sql.exec(`INSERT INTO rank_outbox (id, week, xp, at) VALUES ('lost-reply', ?, 30, ?)`, now, Date.now());
		});
		expect(await userProgress(userId).flushRanking()).toEqual({ sent: 1, left: 0 });
		expect((await standingOf(userId, now)).me?.xp).toBe(sent.me!.xp + 30);
	});

	it("two learners may use the same attempt ID: each gets their XP", async () => {
		const id = `shared-${crypto.randomUUID()}`;
		const a = await signInGuest();
		const b = await signInGuest();
		await a.record(perfectLesson({ id }));
		await b.record(perfectLesson({ id }));
		expect(await myBoard(a)).toMatchObject({ xp: LESSON_XP });
		expect(await myBoard(b)).toMatchObject({ xp: LESSON_XP });
	});

	it("refuses another set under a used attempt ID, without its review", async () => {
		const guest = await signInGuest();
		const lesson = perfectLesson();
		await guest.record(lesson);
		const reused = { ...perfectMock(), id: lesson.id };
		const res = await guest.post("/api/attempts", reused);
		expect(res.status).toBe(409);
		expect(res.body).toEqual({ error: "attempt_conflict" });
		// Another unit's lesson under the same ID is refused too; the same lesson again is a retry.
		const otherUnit = attempt("lesson", "ana-u2", answersFor(unit("ana-u2").questionIds), { id: lesson.id });
		expect((await guest.post("/api/attempts", otherUnit)).body).toEqual({ error: "attempt_conflict" });
		expect((await guest.post("/api/attempts", lesson)).status).toBe(200);
		// The mock was not used up: its first real attempt still counts.
		await guest.record(perfectMock());
		expect(await myBoard(guest)).toMatchObject({ xp: LESSON_XP + MOCK_XP });
	});

	it("concurrent sends count each attempt once", async () => {
		const guest = await signInGuest();
		const { id: userId } = await guest.me();
		await guest.record(perfectLesson());
		await guest.record(perfectLesson());
		const stub = userProgress(userId);
		await Promise.all([stub.flushRanking(), stub.flushRanking(), stub.flushRanking(), guest.get("/api/ranking")]);
		expect(await myBoard(guest)).toMatchObject({ xp: 2 * LESSON_XP });
	});

	it("an alarm sends what could not be sent at once", async () => {
		const guest = await signInGuest();
		const { id: userId } = await guest.me();
		await userProgress(userId).saveProfile(userId, validProfile as Profile); // initializes schema and stores user ID
		const week = weekIdOf(Date.now());
		const stub = userProgress(userId);
		await runInDurableObject(stub, async (_instance, state) => {
			state.storage.sql.exec(`INSERT INTO rank_outbox (id, week, xp, at) VALUES ('queued-1', ?, 25, ?)`, week, Date.now());
			await state.storage.setAlarm(Date.now() + 30_000);
		});
		expect(await runDurableObjectAlarm(stub)).toBe(true);
		expect((await leaderboard(week).standings(week, userId)).me).toMatchObject({ xp: 25 });
		const after = await runInDurableObject(stub, async (_instance, state) => ({
			queued: state.storage.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM rank_outbox`).one().n,
			alarm: await state.storage.getAlarm(),
		}));
		expect(after).toEqual({ queued: 0, alarm: null });
	});
});

describe("mock exams: only the first attempt counts", () => {
	it("a retake earns XP for the learner but no ranked XP, even after a reset", async () => {
		const guest = await signInGuest();
		const first = await guest.record(perfectMock());
		expect(first.attempt.xp).toBe(MOCK_XP);
		expect(await myBoard(guest)).toMatchObject({ xp: MOCK_XP });

		const retake = await guest.record(perfectMock());
		expect(retake.attempt.xp).toBe(MOCK_XP);
		expect(retake.summary.xp).toBe(2 * MOCK_XP);
		expect(await myBoard(guest)).toMatchObject({ xp: MOCK_XP });

		// Resetting progress does not make the mock new again.
		expect((await guest.post("/api/progress/reset")).status).toBe(200);
		expect((await guest.progress()).xp).toBe(0);
		const afterReset = await guest.record(perfectMock());
		expect(afterReset.summary.xp).toBe(MOCK_XP);
		expect(await myBoard(guest)).toMatchObject({ xp: MOCK_XP });

		// A lesson still counts.
		await guest.record(perfectLesson());
		expect(await myBoard(guest)).toMatchObject({ xp: MOCK_XP + LESSON_XP });
	});

	it("a submitted mock with no correct answer still uses up its first attempt", async () => {
		const guest = await signInGuest();
		await guest.record(attempt("mock", "mock-1", MOCK_IDS.map((questionId) => ({ questionId, choice: null }))));
		await guest.record(perfectMock());
		expect(await myBoard(guest)).toMatchObject({ rank: null, xp: 0 });
	});

	it("counts mock exams taken before the league as taken (schema v2 -> v3)", async () => {
		const guest = await signInGuest();
		const { id: userId } = await guest.me();
		await guest.record(perfectMock());
		// Turn the object back into a version-2 one: no league ledger, schema_version 2.
		await runInDurableObject(userProgress(userId), (instance, state) => {
			for (const t of ["rank_days", "rank_mocks", "rank_outbox"]) state.storage.sql.exec(`DROP TABLE ${t}`);
			state.storage.sql.exec(`UPDATE meta SET value = '2' WHERE key = 'schema_version'`);
			(instance as unknown as { schemaReady: boolean }).schemaReady = false;
		});
		const before = (await myBoard(guest)).xp;
		await guest.record(perfectMock());
		expect((await myBoard(guest)).xp).toBe(before);
		const ledger = await runInDurableObject(userProgress(userId), (_instance, state) => ({
			version: state.storage.sql.exec<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema_version'`).one().value,
			mocks: state.storage.sql.exec<{ set_id: string }>(`SELECT set_id FROM rank_mocks`).toArray().map((r) => r.set_id),
		}));
		expect(ledger).toEqual({ version: "4", mocks: ["mock-1"] });
	});
});

describe(`daily cap: ${RANKING_DAILY_XP_CAP} ranked XP a Bangkok day`, () => {
	it("caps the board, not the learner's own XP", async () => {
		const guest = await signInGuest();
		let summaryXp = 0;
		for (let i = 0; i < 9; i++) summaryXp = (await guest.record(perfectLesson())).summary.xp;
		expect(summaryXp).toBe(9 * LESSON_XP); // 540
		expect(await myBoard(guest)).toMatchObject({ xp: RANKING_DAILY_XP_CAP });
	});

	it("counts the part of a set that fits, and starts again the next Bangkok day", async () => {
		const week = "2031-W10";
		const userId = `cap-${crypto.randomUUID()}`;
		const stub = userProgress(userId);
		const wednesday = quietWednesday(week);
		const lesson = (now: number) => {
			const scored = scoreRequest(perfectLesson(), now);
			if ("error" in scored) throw new Error(scored.error);
			return stub.recordAttempt(userId, scored.attempt, now);
		};
		for (let i = 0; i < 8; i++) await lesson(wednesday + i * 60_000);
		expect((await standingOf(userId, week)).me?.xp).toBe(480);
		await lesson(wednesday + 9 * 60_000); // 20 of its 60 fit
		expect((await standingOf(userId, week)).me?.xp).toBe(500);
		await lesson(wednesday + 10 * 60_000);
		expect((await standingOf(userId, week)).me?.xp).toBe(500);
		// 23:59:59.999 is still Wednesday; Thursday 00:00 Bangkok is a new day.
		const thursday = weekRange(week).start + 3 * DAY_MS;
		await lesson(thursday - 1);
		expect((await standingOf(userId, week)).me?.xp).toBe(500);
		await lesson(thursday);
		expect((await standingOf(userId, week)).me?.xp).toBe(500 + LESSON_XP);
		const days = await runInDurableObject(stub, (_instance, state) =>
			state.storage.sql.exec<{ day: string; xp: number }>(`SELECT day, xp FROM rank_days ORDER BY day`).toArray(),
		);
		expect(days).toEqual([
			{ day: bangkokDay(wednesday), xp: 500 },
			{ day: bangkokDay(thursday), xp: LESSON_XP },
		]);
	});

	it("uses the server's day and week, not a backdated finishedAt", async () => {
		const guest = await signInGuest();
		const { id: userId } = await guest.me();
		const now = Date.now();
		await guest.record(perfectLesson({ startedAt: now - 6 * DAY_MS - 60_000, finishedAt: now - 6 * DAY_MS }));
		expect(await myBoard(guest)).toMatchObject({ xp: LESSON_XP });
		const days = await runInDurableObject(userProgress(userId), (_instance, state) =>
			state.storage.sql.exec<{ day: string }>(`SELECT day FROM rank_days`).toArray().map((d) => d.day),
		);
		expect(days).toEqual([bangkokDay(Date.now())]);
	});

	it("does not charge the cap again for an attempt resent after a reset", async () => {
		const guest = await signInGuest();
		const { id: userId } = await guest.me();
		const lesson = perfectLesson();
		await guest.record(lesson); // say its reply was lost
		expect((await guest.post("/api/progress/reset")).status).toBe(200);
		await guest.record(lesson); // the app sends it again: new to the erased history
		const days = await runInDurableObject(userProgress(userId), (_instance, state) =>
			state.storage.sql.exec<{ xp: number }>(`SELECT xp FROM rank_days`).toArray().map((d) => d.xp),
		);
		expect(days).toEqual([LESSON_XP]);
		expect(await myBoard(guest)).toMatchObject({ xp: LESSON_XP });
	});

	it("keeps an attempt ID to its set after a reset", async () => {
		const guest = await signInGuest();
		const lesson = perfectLesson();
		await guest.record(lesson);
		expect((await guest.post("/api/progress/reset")).status).toBe(200);
		// A mock under the lesson's ID gets no review and does not use up the mock.
		const reused = await guest.post("/api/attempts", { ...perfectMock(), id: lesson.id });
		expect(reused.status).toBe(409);
		expect(reused.body).toEqual({ error: "attempt_conflict" });
		await guest.record(perfectMock());
		expect(await myBoard(guest)).toMatchObject({ xp: LESSON_XP + MOCK_XP });
	});

	it("moves charged attempts with a guest, so a resend to the account is not charged again", async () => {
		const guest = await signInGuest();
		const { id: guestId } = await guest.me();
		const lesson = perfectLesson();
		await guest.record(lesson); // its reply lost; another tab resets
		expect((await guest.post("/api/progress/reset")).status).toBe(200);
		const accountId = `account-${crypto.randomUUID()}`;
		const account = userProgress(accountId);
		await account.importData(await userProgress(guestId).exportData(), Date.now(), accountId);
		const scored = scoreRequest(lesson, Date.now());
		if ("error" in scored) throw new Error(scored.error);
		// The account takes the resend (the guest's reset erased the attempt itself)...
		const res = await account.recordAttempt(accountId, scored.attempt, Date.now());
		expect(res).not.toHaveProperty("error");
		expect((await account.getSummary(accountId)).totals.attempts).toBe(1);
		// ... without ranked XP a second time.
		const days = await runInDurableObject(account, (_instance, state) =>
			state.storage.sql.exec<{ xp: number }>(`SELECT xp FROM rank_days`).toArray().map((d) => d.xp),
		);
		expect(days).toEqual([LESSON_XP]);
	});

	it("survives resetting progress", async () => {
		const guest = await signInGuest();
		for (let i = 0; i < 8; i++) await guest.record(perfectLesson());
		expect(await myBoard(guest)).toMatchObject({ xp: 480 });
		expect((await guest.post("/api/progress/reset")).status).toBe(200);
		const after = await guest.record(perfectLesson());
		expect(after.summary.xp).toBe(LESSON_XP);
		expect(await myBoard(guest)).toMatchObject({ xp: RANKING_DAILY_XP_CAP });
	});
});

describe("display names", () => {
	it("sets, shows and clears the board name", async () => {
		const guest = await signInGuest();
		const { id: userId } = await guest.me();
		await guest.record(perfectLesson());
		const nickname = nicknameFor(userId);
		expect(await guest.progress()).toMatchObject({ displayName: null, nickname });

		const set = await guest.put<DisplayNameResponse>("/api/display-name", { name: "  น้องผึ้ง   2027 " });
		expect(set.status).toBe(200);
		expect(set.body).toEqual({ displayName: "น้องผึ้ง 2027", nickname });
		const { body } = await ranking(guest);
		expect(body.me.name).toBe("น้องผึ้ง 2027");
		expect(body.top.find((r) => r.me)?.name).toBe("น้องผึ้ง 2027");
		expect(await guest.progress()).toMatchObject({ displayName: "น้องผึ้ง 2027", nickname });

		const cleared = await guest.put<DisplayNameResponse>("/api/display-name", { name: null });
		expect(cleared.body).toEqual({ displayName: null, nickname });
		expect((await ranking(guest)).body.top.find((r) => r.me)?.name).toBe(nickname);
	});

	it("renames last week's row too", async () => {
		const guest = await signInGuest();
		const { id: userId } = await guest.me();
		const previous = previousWeekId(weekIdOf(Date.now()));
		// Sent before the previous week settled.
		const beforeSettle = weekRange(previous).end + RANKING_SETTLE_MS - 1;
		await leaderboard(previous).addXp(previous, { id: `old-${userId}`, userId, name: nicknameFor(userId), xp: 70, at: 1 }, beforeSettle);
		await guest.put("/api/display-name", { name: "Bee Keen" });
		const { body } = await ranking(guest, "previous");
		expect(body.me).toMatchObject({ name: "Bee Keen", xp: 70 });
		expect(body.top.find((r) => r.me)).toMatchObject({ name: "Bee Keen", xp: 70 });
	});

	it("an older name never replaces a newer one on the board, whatever the order", async () => {
		const week = "2031-W30";
		const board = leaderboard(week);
		await board.addXp(week, { id: "n1", userId: "names", name: "ชื่อใหม่", nameVer: 2, xp: 10, at: 1 });
		await board.addXp(week, { id: "n2", userId: "names", name: "ชื่อเก่า", nameVer: 1, xp: 10, at: 2 });
		await board.rename(week, "names", "ชื่อเก่า", 1);
		expect((await board.standings(week, "names")).me).toEqual({ rank: 1, xp: 20, name: "ชื่อใหม่" });
		await board.rename(week, "names", "ชื่อล่าสุด", 3);
		expect((await board.standings(week, "names")).me?.name).toBe("ชื่อล่าสุด");
		// A rename can arrive before the user's first XP, which was sent earlier with the older name.
		await board.rename(week, "first", "ชื่อใหม่", 2);
		await board.addXp(week, { id: "f1", userId: "first", name: "ชื่อเก่า", nameVer: 1, xp: 10, at: 3 });
		expect((await board.standings(week, "first")).me?.name).toBe("ชื่อใหม่");
	});

	it("a board that refuses a rename does not hold back XP for the others", async () => {
		const guest = await signInGuest();
		const { id: userId } = await guest.me();
		await guest.record(perfectLesson());
		const previous = previousWeekId(weekIdOf(Date.now()));
		// Last week's board fails every call (bound to another week). workerd logs each refusal as an
		// "uncaught exception" from the board; the progress object handles it.
		await runInDurableObject(leaderboard(previous), (instance, state) => {
			state.storage.sql.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
			state.storage.sql.exec(`INSERT INTO meta (key, value) VALUES ('week', '2031-W01') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
			(instance as unknown as { boundWeekCache: string | null }).boundWeekCache = null;
		});
		expect((await guest.put("/api/display-name", { name: "Bee Keen" })).status).toBe(200);
		await guest.record(perfectLesson());
		const { body } = await ranking(guest);
		expect(body.me).toMatchObject({ xp: 2 * LESSON_XP, name: "Bee Keen" });
		expect(body.top.find((r) => r.me)?.name).toBe("Bee Keen");
		// The rename is still pending, with its alarm, until last week's board takes it.
		const pending = await runInDurableObject(userProgress(userId), async (_instance, state) => ({
			sync: state.storage.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM meta WHERE key = 'name_sync'`).one().n,
			alarm: await state.storage.getAlarm(),
		}));
		expect(pending.sync).toBe(1);
		expect(pending.alarm).not.toBeNull();
		await runInDurableObject(leaderboard(previous), (instance, state) => {
			state.storage.sql.exec(`UPDATE meta SET value = ? WHERE key = 'week'`, previous);
			(instance as unknown as { boundWeekCache: string | null }).boundWeekCache = null;
		});
		await userProgress(userId).flushRanking();
		const done = await runInDurableObject(userProgress(userId), (_instance, state) =>
			state.storage.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM meta WHERE key = 'name_sync'`).one().n,
		);
		expect(done).toBe(0);
	});

	it("a rename that did not reach a board is sent again, without counting as a change", async () => {
		const guest = await signInGuest();
		const { id: userId } = await guest.me();
		await guest.record(perfectLesson());
		await guest.put("/api/display-name", { name: "Bee Keen" });
		const week = weekIdOf(Date.now());
		const lostRename = async () => {
			await runInDurableObject(leaderboard(week), (_instance, state) => {
				state.storage.sql.exec(`UPDATE entries SET name = 'stale', name_ver = 0 WHERE user_id = ?`, userId);
			});
			await runInDurableObject(userProgress(userId), (_instance, state) => {
				state.storage.sql.exec(`INSERT INTO meta (key, value) VALUES ('name_sync', 'true') ON CONFLICT (key) DO UPDATE SET value = 'true'`);
			});
		};
		// Reading the board sends it.
		await lostRename();
		expect((await ranking(guest)).body.top.find((r) => r.me)?.name).toBe("Bee Keen");
		// So does saving the same name again, which is not a change.
		await lostRename();
		expect((await guest.put("/api/display-name", { name: "Bee Keen" })).status).toBe(200);
		expect((await leaderboard(week).standings(week, userId)).me?.name).toBe("Bee Keen");
		const changes = await runInDurableObject(userProgress(userId), (_instance, state) =>
			JSON.parse(state.storage.sql.exec<{ value: string }>(`SELECT value FROM meta WHERE key = 'display_name_changes'`).one().value),
		);
		expect(changes).toHaveLength(1);
	});

	it.each<[unknown, string]>([
		[{ name: "ไอ้ควายเอ๊ย" }, "profanity"],
		[{ name: "F u c k" }, "profanity"],
		[{ name: "x" }, "too_short"],
		[{ name: "a".repeat(21) }, "too_long"],
		[{ name: "ผึ้ง🐝" }, "invalid_chars"],
		[{ name: "<b>bee</b>" }, "invalid_chars"],
		[{ name: "Admin" }, "reserved"],
		[{ name: 42 }, "empty"],
		[{ name: "   " }, "empty"],
		[{}, "empty"],
	])("rejects %j (%s)", async (body, reason) => {
		const guest = await signInGuest();
		const res = await guest.put("/api/display-name", body);
		expect(res.status).toBe(400);
		expect(res.body).toEqual({ error: "invalid_name", reason });
		expect((await guest.progress()).displayName).toBeNull();
	});

	it("needs a session and the app's own origin", async () => {
		expect((await new Client().put("/api/display-name", { name: "Bee Keen" })).status).toBe(401);
		const guest = await signInGuest();
		expect((await guest.put("/api/display-name", { name: "Bee Keen" }, { origin: "https://evil.example" })).status).toBe(403);
		expect((await guest.put("/api/display-name", { name: "Bee Keen" }, { origin: ORIGIN })).status).toBe(200);
	});

	it(`allows ${DISPLAY_NAME_CHANGES_PER_DAY} changes a day`, async () => {
		const guest = await signInGuest();
		for (let i = 0; i < DISPLAY_NAME_CHANGES_PER_DAY; i++) {
			expect((await guest.put("/api/display-name", { name: `Bee ${i}x` })).status).toBe(200);
		}
		// Setting the same name again is not a change.
		expect((await guest.put("/api/display-name", { name: `Bee ${DISPLAY_NAME_CHANGES_PER_DAY - 1}x` })).status).toBe(200);
		const limited = await guest.put("/api/display-name", { name: "One More" });
		expect(limited.status).toBe(429);
		expect(limited.body).toEqual({ error: "too_many_renames" });
		// Resetting progress keeps the name and the limit.
		expect((await guest.post("/api/progress/reset")).status).toBe(200);
		expect((await guest.progress()).displayName).toBe(`Bee ${DISPLAY_NAME_CHANGES_PER_DAY - 1}x`);
		expect((await guest.put("/api/display-name", { name: "One More" })).status).toBe(429);
	});
});

describe("guest -> Google: board XP moves with the progress", () => {
	let google: FakeGoogle;
	beforeAll(async () => {
		google = await createFakeGoogle();
	});
	beforeEach(() => {
		mockGoogleCerts([google.publicJwk]);
	});
	afterEach(() => {
		vi.restoreAllMocks();
	});

	async function signInWithGoogle(client: Client, tag: string) {
		const who = { sub: `2000${tag}`, email: `board-${tag}@example.com`, name: `Board ${tag}` };
		const res = await client.post("/api/auth/sign-in/social", { provider: "google", idToken: { token: await signGoogleIdToken(google, who) } });
		expect(res.status, JSON.stringify(res.body)).toBe(200);
		return res.body.user.id as string;
	}

	it("a move whose fence lapsed keeps the guest instead of erasing it", async () => {
		const guest = await signInGuest();
		const { id: guestId } = await guest.me();
		await guest.record(perfectLesson());
		const stub = userProgress(guestId);
		const move = await stub.exportForMove("account-slow");
		if ("error" in move) throw new Error(move.error);
		await runInDurableObject(stub, (_instance, state) => {
			state.storage.sql.exec(
				`UPDATE meta SET value = ? WHERE key = 'moving'`,
				JSON.stringify({ at: Date.now() - 3 * 60_000, token: move.token }),
			);
		});
		expect(await stub.finishMove(move.token, "account-slow")).toBe(false);
		expect((await guest.progress()).totals.attempts).toBe(1);
	});

	it("only the move that set the fence can finish it or lift it", async () => {
		const guest = await signInGuest();
		const { id: guestId } = await guest.me();
		await guest.record(perfectLesson());
		const stub = userProgress(guestId);
		const first = await stub.exportForMove("account-x");
		if ("error" in first) throw new Error(first.error);
		// The first move's fence lapses and a second sign-in fences the guest again.
		await runInDurableObject(stub, (_instance, state) => {
			state.storage.sql.exec(
				`UPDATE meta SET value = ? WHERE key = 'moving'`,
				JSON.stringify({ at: Date.now() - 3 * 60_000, token: first.token }),
			);
		});
		await stub.endMove(first.token);
		const second = await stub.exportForMove("account-x");
		if ("error" in second) throw new Error(second.error);
		expect(second.token).not.toBe(first.token);
		// The slow first move can neither lift the second fence nor erase the guest.
		await stub.endMove(first.token);
		expect(await stub.exportForMove("account-x")).toEqual({ error: "moving" });
		expect(await stub.finishMove(first.token, "account-x")).toBe(false);
		expect((await guest.progress()).totals.attempts).toBe(1);
		// The second move still owns it.
		await stub.endMove(second.token);
		const third = await stub.exportForMove("account-x");
		expect("token" in third).toBe(true);
	});

	it("moves one guest to at most one account, even when two sign-ins overlap", async () => {
		const guest = await signInGuest();
		const { id: guestId } = await guest.me();
		await guest.record(perfectLesson());
		expect((await myBoard(guest)).xp).toBe(LESSON_XP);
		const ns = exports.UserProgress as unknown as DurableObjectNamespace<UserProgress>;
		const [a, b] = [`account-a-${crypto.randomUUID()}`, `account-b-${crypto.randomUUID()}`];
		const outcomes = await Promise.allSettled([moveProgress(env.DB, ns, guestId, a), moveProgress(env.DB, ns, guestId, b)]);
		expect(outcomes.some((o) => o.status === "fulfilled")).toBe(true);
		const week = weekIdOf(Date.now());
		await userProgress(a).flushRanking().catch(() => {});
		await userProgress(b).flushRanking().catch(() => {});
		const xpA = (await leaderboard(week).standings(week, a)).me?.xp ?? 0;
		const xpB = (await leaderboard(week).standings(week, b)).me?.xp ?? 0;
		expect(xpA + xpB).toBe(LESSON_XP);
		expect((await leaderboard(week).standings(week, guestId)).me).toBeNull();
	});

	it("a board that fails for one week does not hold back another week's move", async () => {
		// One fixed time for the lesson and the move: both boards are known, whatever the clock.
		const week = "2031-W40";
		const at = quietWednesday(week);
		const previous = previousWeekId(week);
		const guestId = `guest-${crypto.randomUUID()}`;
		const scored = scoreRequest(perfectLesson(), at);
		if ("error" in scored) throw new Error(scored.error);
		expect(await userProgress(guestId).recordAttempt(guestId, scored.attempt, at)).not.toHaveProperty("error");
		await userProgress(guestId).flushRanking();
		expect((await leaderboard(week).standings(week, guestId)).me).toMatchObject({ xp: LESSON_XP });
		// Last week's board fails every call (workerd logs each refusal as an "uncaught exception").
		await runInDurableObject(leaderboard(previous), (_instance, state) => {
			state.storage.sql.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
			state.storage.sql.exec(`INSERT INTO meta (key, value) VALUES ('week', '2031-W02') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
		});
		const accountId = `account-${crypto.randomUUID()}`;
		const account = userProgress(accountId);
		await account.importData(await userProgress(guestId).exportData(), at, accountId);
		expect((await leaderboard(week).standings(week, accountId)).me).toMatchObject({ xp: LESSON_XP });
		expect((await leaderboard(week).standings(week, guestId)).me).toBeNull();
		const queued = await runInDurableObject(account, (_instance, state) =>
			state.storage.sql.exec<{ week: string }>(`SELECT week FROM rank_outbox`).toArray().map((r) => r.week),
		);
		expect(queued).toEqual([previous]);
		await runInDurableObject(leaderboard(previous), (_instance, state) => {
			state.storage.sql.exec(`UPDATE meta SET value = ? WHERE key = 'week'`, previous);
		});
		expect(await account.flushRanking()).toMatchObject({ left: 0 });
	});

	it("removes the guest's row and adds its XP to the account", async () => {
		const guest = await signInGuest();
		const guestId = (await guest.me()).id;
		await guest.record(perfectLesson());
		await guest.record(perfectLesson());
		const week = weekIdOf(Date.now());
		expect((await myBoard(guest)).xp).toBe(2 * LESSON_XP);
		const playersBefore = (await ranking(guest)).body.players;

		const googleId = await signInWithGoogle(guest, "move");
		const { body } = await ranking(guest);
		expect(body.me).toMatchObject({ xp: 2 * LESSON_XP, name: nicknameFor(googleId), inTop: true });
		expect(body.players).toBe(playersBefore);
		expect(body.top.some((r) => r.name === nicknameFor(guestId))).toBe(false);
		expect((await leaderboard(week).standings(week, guestId)).me).toBeNull();

		// A late delta from the guest's object is ignored.
		expect(await leaderboard(week).addXp(week, { id: "late", userId: guestId, name: "late", xp: 10, at: Date.now() })).toEqual({
			applied: false,
		});
	});

	it("merges a second guest within the account's daily cap, keeping the guest's name if the account has none", async () => {
		const first = await signInGuest();
		for (let i = 0; i < 8; i++) await first.record(perfectLesson());
		const googleId = await signInWithGoogle(first, "cap");
		expect(await myBoard(first)).toMatchObject({ xp: 480 });

		const second = await signInGuest();
		await second.record(perfectLesson());
		await second.record(perfectLesson());
		await second.put("/api/display-name", { name: "ผึ้งสองเครื่อง" });
		expect(await signInWithGoogle(second, "cap")).toBe(googleId);

		expect(await myBoard(second)).toMatchObject({ xp: RANKING_DAILY_XP_CAP, name: "ผึ้งสองเครื่อง" });
		expect(await myBoard(first)).toMatchObject({ xp: RANKING_DAILY_XP_CAP, name: "ผึ้งสองเครื่อง" });
		// And the account cannot earn more ranked XP today.
		await first.record(perfectLesson());
		expect(await myBoard(first)).toMatchObject({ xp: RANKING_DAILY_XP_CAP });
	});

	it("renames the account's row to the guest's name even when the merge adds no XP", async () => {
		const first = await signInGuest();
		for (let i = 0; i < 9; i++) await first.record(perfectLesson());
		const googleId = await signInWithGoogle(first, "noxp");
		expect(await myBoard(first)).toMatchObject({ xp: RANKING_DAILY_XP_CAP, name: nicknameFor(googleId) });

		const second = await signInGuest();
		await second.record(perfectLesson());
		await second.put("/api/display-name", { name: "ผึ้งเครื่องใหม่" });
		await signInWithGoogle(second, "noxp");
		const week = weekIdOf(Date.now());
		await vi.waitFor(async () => expect((await leaderboard(week).standings(week, googleId)).me?.name).toBe("ผึ้งเครื่องใหม่"));
		const { body } = await ranking(first);
		expect(body.me).toMatchObject({ xp: RANKING_DAILY_XP_CAP, name: "ผึ้งเครื่องใหม่" });
		expect(body.top.find((r) => r.me)?.name).toBe("ผึ้งเครื่องใหม่");
	});

	it("a move sent again sends XP an earlier try left queued", async () => {
		const guestId = `guest-${crypto.randomUUID()}`;
		const accountId = `account-${crypto.randomUUID()}`;
		const week = weekIdOf(Date.now());
		const dump = {
			version: 1 as const,
			profile: null,
			attempts: [],
			reports: [],
			ranking: { userId: guestId, displayName: null, days: [{ day: bangkokDay(Date.now()), xp: 40 }], mocks: [] },
		};
		const account = userProgress(accountId);
		await account.importData(dump, Date.now(), accountId);
		await account.flushRanking();
		expect((await leaderboard(week).standings(week, accountId)).me?.xp).toBe(40);
		// The first try stopped after queueing (say, a board call failed): its XP is queued, with no alarm.
		await runInDurableObject(account, async (_instance, state) => {
			state.storage.sql.exec(`INSERT INTO rank_outbox (id, week, xp, at) VALUES ('left-over', ?, 25, ?)`, week, Date.now());
			await state.storage.deleteAlarm();
		});
		await account.importData(dump, Date.now(), accountId); // adds nothing new
		await vi.waitFor(async () => expect((await leaderboard(week).standings(week, accountId)).me?.xp).toBe(65));
	});

	it("a guest moved again adds only what it earned since the first move", async () => {
		// One fixed Bangkok day for both lessons and every move: one day row, whatever the clock.
		const week = "2031-W41";
		const at = quietWednesday(week);
		const guestId = `guest-${crypto.randomUUID()}`;
		const accountId = `account-${crypto.randomUUID()}`;
		const account = userProgress(accountId);
		await recordAt(guestId, perfectLesson(), at);
		await userProgress(guestId).flushRanking();
		await account.importData(await userProgress(guestId).exportData(), at, accountId);
		await account.flushRanking();
		expect((await leaderboard(week).standings(week, accountId)).me?.xp).toBe(LESSON_XP);
		// The first move was too slow to erase the guest, who kept learning before signing in again.
		await recordAt(guestId, perfectLesson(), at + 60_000);
		await userProgress(guestId).flushRanking();
		expect((await leaderboard(week).standings(week, guestId)).me).toBeNull();
		await account.importData(await userProgress(guestId).exportData(), at + 120_000, accountId);
		await account.flushRanking();
		expect((await leaderboard(week).standings(week, accountId)).me?.xp).toBe(2 * LESSON_XP);
		// A third move with nothing new adds nothing.
		await account.importData(await userProgress(guestId).exportData(), at + 180_000, accountId);
		await account.flushRanking();
		expect((await leaderboard(week).standings(week, accountId)).me?.xp).toBe(2 * LESSON_XP);
		expect((await rankDays(accountId)).map((d) => d.xp)).toEqual([2 * LESSON_XP]);
	});

	it("an account reset keeps what each guest already gave", async () => {
		const week = "2031-W46";
		const at = quietWednesday(week);
		const guestId = `guest-${crypto.randomUUID()}`;
		await recordAt(guestId, perfectLesson(), at);
		const dump = await userProgress(guestId).exportData();
		const accountId = `account-${crypto.randomUUID()}`;
		const account = userProgress(accountId);
		await account.importData(dump, at, accountId);
		await account.flushRanking();
		expect(await account.erase({ keepRanking: true })).toEqual({ ok: true });
		await account.importData(dump, at, accountId); // the same guest, signed in again
		await account.flushRanking();
		expect((await leaderboard(week).standings(week, accountId)).me?.xp).toBe(LESSON_XP);
		expect((await rankDays(accountId)).map((d) => d.xp)).toEqual([LESSON_XP]);
	});

	it("a guest's mock exam counts for an account that never took it, also when moved again", async () => {
		const week = "2031-W44";
		const at = quietWednesday(week);
		const guestId = `guest-${crypto.randomUUID()}`;
		await recordAt(guestId, perfectMock(), at);
		await recordAt(guestId, perfectLesson(), at);
		await userProgress(guestId).flushRanking();
		const accountId = `account-${crypto.randomUUID()}`;
		const account = userProgress(accountId);
		// The guest's attempts move with it (the mock's row carries the guest's attempt ID).
		await account.importData(await userProgress(guestId).exportData(), at, accountId);
		await account.flushRanking();
		expect((await leaderboard(week).standings(week, accountId)).me?.xp).toBe(MOCK_XP + LESSON_XP);
		await account.importData(await userProgress(guestId).exportData(), at, accountId);
		await account.flushRanking();
		expect((await leaderboard(week).standings(week, accountId)).me?.xp).toBe(MOCK_XP + LESSON_XP);
		expect((await rankDays(accountId)).map((d) => d.xp)).toEqual([MOCK_XP + LESSON_XP]);
		// The mock counts as taken for the account: a retake earns no ranked XP.
		await recordAt(accountId, perfectMock(), at + 60_000);
		expect((await rankDays(accountId)).map((d) => d.xp)).toEqual([MOCK_XP + LESSON_XP]);
	});

	it("a mock exam both took counts once when the guest joins the account", async () => {
		const week = "2031-W48";
		const at = quietWednesday(week);
		const accountId = `account-${crypto.randomUUID()}`;
		const account = userProgress(accountId);
		await recordAt(accountId, perfectMock(), at);
		await account.flushRanking();
		const guestId = `guest-${crypto.randomUUID()}`;
		await recordAt(guestId, perfectMock(), at);
		await recordAt(guestId, perfectLesson(), at);
		await userProgress(guestId).flushRanking();
		expect((await leaderboard(week).standings(week, guestId)).me?.xp).toBe(MOCK_XP + LESSON_XP);
		await account.importData(await userProgress(guestId).exportData(), at, accountId);
		await account.flushRanking();
		expect((await leaderboard(week).standings(week, accountId)).me?.xp).toBe(MOCK_XP + LESSON_XP);
		expect((await leaderboard(week).standings(week, guestId)).me).toBeNull();
	});

	it("a guest's weekly XP goes to one account, also when it signs in again with another", async () => {
		const week = "2031-W43";
		const previous = previousWeekId(week);
		const at = quietWednesday(week);
		const guestId = `guest-${crypto.randomUUID()}`;
		await recordAt(guestId, perfectLesson(), quietWednesday(previous));
		await recordAt(guestId, perfectLesson(), at);
		await userProgress(guestId).flushRanking();
		const guest = userProgress(guestId);
		const [a, b] = [`account-a-${crypto.randomUUID()}`, `account-b-${crypto.randomUUID()}`];
		// The move to A: last week's board cannot be reached (its transfer stays queued), and the
		// move takes longer than the fence, so the guest is kept and the sign-in fails.
		await breakBoard(previous, true);
		const toA = await guest.exportForMove(a);
		if ("error" in toA) throw new Error(toA.error);
		await userProgress(a).importData(toA.dump, at, a);
		await runInDurableObject(guest, (_instance, state) => {
			state.storage.sql.exec(`UPDATE meta SET value = ? WHERE key = 'moving'`, JSON.stringify({ at: Date.now() - 3 * 60_000, token: toA.token }));
		});
		expect(await guest.finishMove(toA.token, a)).toBe(false);
		// The guest keeps learning (the board now ignores the guest), then signs in with B instead.
		await recordAt(guestId, perfectLesson(), at + 60_000);
		await userProgress(guestId).flushRanking();
		const ns = exports.UserProgress as unknown as DurableObjectNamespace<UserProgress>;
		await moveProgress(env.DB, ns, guestId, b, at + 120_000);
		// B gets the progress and none of the weekly XP.
		expect((await userProgress(b).getSummary(b)).totals.attempts).toBe(3);
		expect(await rankDays(b)).toEqual([]);
		expect(await userProgress(b).flushRanking()).toEqual({ sent: 0, left: 0 });
		// A gets both weeks, with the lesson finished after its own move, once last week's board is back.
		await breakBoard(previous, false);
		expect(await userProgress(a).flushRanking()).toMatchObject({ left: 0 });
		expect((await leaderboard(week).standings(week, a)).me?.xp).toBe(2 * LESSON_XP);
		expect((await leaderboard(previous).standings(previous, a)).me?.xp).toBe(LESSON_XP);
		for (const w of [week, previous]) {
			expect((await leaderboard(w).standings(w, b)).me).toBeNull();
			expect((await leaderboard(w).standings(w, guestId)).me).toBeNull();
		}
	});

	it.each([false, true])("reconciles an unanswered import (committed: %s) before another move", async (committed) => {
		const week = "2031-W51";
		const at = quietWednesday(week);
		const guestId = `guest-${crypto.randomUUID()}`;
		const [a, b] = [`account-a-${crypto.randomUUID()}`, `account-b-${crypto.randomUUID()}`];
		await recordAt(guestId, perfectLesson(), at);
		const guest = userProgress(guestId);
		const toA = await guest.exportForMove(a);
		if ("error" in toA) throw new Error(toA.error);
		const ns = exports.UserProgress as unknown as DurableObjectNamespace<UserProgress>;
		await expect(moveProgress(env.DB, ns, guestId, b, at)).rejects.toThrow("already being moved");

		const originalImport = { guestId, token: toA.token };
		if (committed) {
			await userProgress(a).importData(toA.dump, at, a, originalImport);
			await userProgress(a).erase({ keepRanking: true });
		}
		// The write fence expires without the source receiving the result of A's import.
		await runInDurableObject(guest, (_instance, state) => {
			state.storage.sql.exec(`UPDATE meta SET value = ? WHERE key = 'moving'`, JSON.stringify({ at: Date.now() - 3 * 60_000, token: toA.token }));
		});
		await recordAt(guestId, perfectLesson(), at + 60_000);
		await moveProgress(env.DB, ns, guestId, b, at + 60_000);

		if (!committed) {
			expect(await userProgress(a).importData(toA.dump, at, a, originalImport)).toEqual({ attemptsAdded: 0, cancelled: true });
		}
		const [owner, other] = committed ? [a, b] : [b, a];
		expect((await leaderboard(week).standings(week, owner)).me?.xp).toBe(2 * LESSON_XP);
		expect((await leaderboard(week).standings(week, other)).me).toBeNull();
		expect((await userProgress(b).getSummary(b)).totals.attempts).toBe(2);
	});

	it("a set accepted by both under one ID counts once when the guest joins", async () => {
		const week = "2031-W50";
		const at = quietWednesday(week);
		const guestId = `guest-${crypto.randomUUID()}`;
		const accountId = `account-${crypto.randomUUID()}`;
		// The app sent the same sets to both (say, a reply lost while the session changed).
		const mock = perfectMock();
		const lesson = perfectLesson();
		for (const userId of [accountId, guestId]) {
			await recordAt(userId, mock, at);
			await recordAt(userId, lesson, at);
			await userProgress(userId).flushRanking();
		}
		const account = userProgress(accountId);
		await account.importData(await userProgress(guestId).exportData(), at, accountId);
		await account.flushRanking();
		expect((await leaderboard(week).standings(week, accountId)).me?.xp).toBe(MOCK_XP + LESSON_XP);
		expect((await rankDays(accountId)).map((d) => d.xp)).toEqual([MOCK_XP + LESSON_XP]);
	});

	it("a move keeps the guest profile's time, so an edit the move refused is still sent after it", async () => {
		const guestId = `guest-${crypto.randomUUID()}`;
		const accountId = `account-${crypto.randomUUID()}`;
		const saved = 1_800_000_000_000;
		await userProgress(guestId).saveProfile(guestId, validProfile as Profile, saved);
		await userProgress(accountId).importData(await userProgress(guestId).exportData(), saved + 60_000, accountId);
		expect((await userProgress(accountId).getSummary(accountId)).profile?.updatedAt).toBe(saved);
		// An account with an older profile of its own: the newer of the two times.
		const other = `account-${crypto.randomUUID()}`;
		await userProgress(other).saveProfile(other, validProfile as Profile, saved - 60_000);
		await userProgress(other).importData(await userProgress(guestId).exportData(), saved + 60_000, other);
		expect((await userProgress(other).getSummary(other)).profile?.updatedAt).toBe(saved);
	});

	it("a move whose import failed leaves the weekly XP to the next account", async () => {
		const week = "2031-W49";
		const at = quietWednesday(week);
		const guestId = `guest-${crypto.randomUUID()}`;
		await recordAt(guestId, perfectLesson(), at);
		const guest = userProgress(guestId);
		const failed = await guest.exportForMove("account-failed");
		if ("error" in failed) throw new Error(failed.error);
		await guest.endMove(failed.token); // what moveProgress does when the import throws
		const accountId = `account-${crypto.randomUUID()}`;
		const next = await guest.exportForMove(accountId);
		if ("error" in next) throw new Error(next.error);
		expect(next.dump.ranking?.movedTo).toBe(accountId);
		await userProgress(accountId).importData(next.dump, at, accountId);
		await userProgress(accountId).flushRanking();
		expect((await leaderboard(week).standings(week, accountId)).me?.xp).toBe(LESSON_XP);
	});

	it("a transfer the board refuses gives the account its daily cap back", async () => {
		const week = "2031-W45";
		const at = quietWednesday(week);
		const guestId = `guest-${crypto.randomUUID()}`;
		await recordAt(guestId, perfectLesson(), at);
		await userProgress(guestId).flushRanking();
		// The guest's week already went to another account.
		const elsewhere = { id: `merge:${guestId}:${week}:1`, userId: "account-first", name: "ก่อน", xp: LESSON_XP, at, fromUserId: guestId };
		expect(await leaderboard(week).transfer(week, elsewhere)).toEqual({ applied: true });
		const accountId = `account-${crypto.randomUUID()}`;
		const account = userProgress(accountId);
		await account.importData(await userProgress(guestId).exportData(), at, accountId);
		await account.flushRanking();
		expect((await leaderboard(week).standings(week, accountId)).me).toBeNull();
		expect((await rankDays(accountId)).map((d) => d.xp)).toEqual([0]);
		// The whole cap is there for the account's own sets.
		for (let i = 0; i < 9; i++) await recordAt(accountId, perfectLesson(), at + i * 60_000);
		await account.flushRanking();
		expect((await leaderboard(week).standings(week, accountId)).me?.xp).toBe(RANKING_DAILY_XP_CAP);
	});

	it("a move counts with the time after the guest's snapshot, so a set from just after Monday 00:00 moves with its week", async () => {
		const week = "2031-W35";
		const monday = weekRange(week).start + 60_000; // 00:01 Bangkok
		const guestId = `guest-${crypto.randomUUID()}`;
		const accountId = `account-${crypto.randomUUID()}`;
		const real = exports.UserProgress as unknown as DurableObjectNamespace<UserProgress>;
		const guest = real.getByName(guestId);
		// The sign-in starts on Sunday 23:59; the guest finishes a set at 00:01, just before the snapshot.
		let now = monday - 120_000;
		vi.spyOn(Date, "now").mockImplementation(() => now);
		const ns = {
			getByName: (name: string) =>
				name !== guestId
					? real.getByName(name)
					: {
							exportForMove: async (to: string) => {
								now = monday;
								await recordAt(guestId, perfectLesson(), monday);
								return guest.exportForMove(to);
							},
							endMove: (token: string, imported?: boolean | null) => guest.endMove(token, imported),
							finishMove: (token: string, to: string) => guest.finishMove(token, to),
							eraseDeleted: () => guest.eraseDeleted(),
						},
		} as unknown as DurableObjectNamespace<UserProgress>;
		await moveProgress(env.DB, ns, guestId, accountId);
		expect(await rankDays(accountId)).toEqual([{ day: bangkokDay(monday), xp: LESSON_XP }]);
		await userProgress(accountId).flushRanking();
		expect((await leaderboard(week).standings(week, accountId)).me?.xp).toBe(LESSON_XP);
		expect((await leaderboard(week).standings(week, guestId)).me).toBeNull();
	});

	it("a sign-in with another account does not rename the account that has the guest's weekly XP", async () => {
		const week = "2031-W37";
		const at = quietWednesday(week);
		const guestId = `guest-${crypto.randomUUID()}`;
		const [a, b] = [`account-a-${crypto.randomUUID()}`, `account-b-${crypto.randomUUID()}`];
		await recordAt(guestId, perfectLesson(), at);
		const guest = userProgress(guestId);
		expect(await guest.setDisplayName(guestId, "ผึ้งแขก", at)).not.toHaveProperty("error");
		// The move to A takes longer than the fence: A has the weekly XP and the guest's name, and the
		// guest is kept.
		const toA = await guest.exportForMove(a);
		if ("error" in toA) throw new Error(toA.error);
		await userProgress(a).importData(toA.dump, at, a);
		await runInDurableObject(guest, (_instance, state) => {
			state.storage.sql.exec(`UPDATE meta SET value = ? WHERE key = 'moving'`, JSON.stringify({ at: Date.now() - 3 * 60_000, token: toA.token }));
		});
		expect(await guest.finishMove(toA.token, a)).toBe(false);
		expect((await userProgress(a).getSummary(a)).displayName).toBe("ผึ้งแขก");
		// A clears its name; the guest picks another one and signs in with B.
		expect(await userProgress(a).setDisplayName(a, null, at + 60_000)).not.toHaveProperty("error");
		expect(await guest.setDisplayName(guestId, "ผึ้งเครื่องเดิม", at + 60_000)).not.toHaveProperty("error");
		await recordAt(guestId, perfectLesson(), at + 60_000);
		const ns = exports.UserProgress as unknown as DurableObjectNamespace<UserProgress>;
		await moveProgress(env.DB, ns, guestId, b, at + 120_000);
		// A gets the new XP but keeps the name it chose (none); B, signed in now, gets the guest's.
		expect(await rankDays(a)).toEqual([{ day: bangkokDay(at), xp: 2 * LESSON_XP }]);
		expect((await userProgress(a).getSummary(a)).displayName).toBeNull();
		expect((await userProgress(b).getSummary(b)).displayName).toBe("ผึ้งเครื่องเดิม");
	});

	it("a board send that fails after the guest moved keeps the alarm that deletes it", async () => {
		const guestId = `guest-${crypto.randomUUID()}`;
		const accountId = `account-${crypto.randomUUID()}`;
		await recordAt(guestId, perfectLesson(), Date.now());
		const guest = userProgress(guestId);
		const move = await guest.exportForMove(accountId);
		if ("error" in move) throw new Error(move.error);
		const after = await runInDurableObject(guest, async (instance: UserProgress, state) => {
			// The alarm's board call is on its way when the move erases the guest, then it fails.
			instance.flushRanking = async () => {
				expect(await instance.finishMove(move.token, accountId)).toBe(true);
				throw new Error("board unreachable");
			};
			try {
				await instance.alarm();
			} finally {
				delete (instance as Partial<UserProgress>).flushRanking;
			}
			return {
				alarm: await state.storage.getAlarm(),
				retired: state.storage.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM meta WHERE key = 'retired'`).one().n,
			};
		});
		expect(after.retired).toBe(1);
		expect(after.alarm).toBeGreaterThan(Date.now() + 23 * 3_600_000);
	});

	it("a moved guest refuses requests that arrive late: its object keeps only a tombstone", async () => {
		const guestId = `guest-${crypto.randomUUID()}`;
		const accountId = `account-${crypto.randomUUID()}`;
		await recordAt(guestId, perfectLesson(), Date.now());
		const ns = exports.UserProgress as unknown as DurableObjectNamespace<UserProgress>;
		await moveProgress(env.DB, ns, guestId, accountId);
		const guest = userProgress(guestId);
		// A request already signed in as the guest: refused (USER_DELETED, 401), not a new guest.
		const scored = scoreRequest(perfectLesson(), Date.now());
		if ("error" in scored) throw new Error(scored.error);
		expect(await rejection(guest.recordAttempt(guestId, scored.attempt, Date.now()))).toBe("user_deleted");
		expect(await rejection(guest.setDisplayName(guestId, "ผึ้งมาช้า"))).toBe("user_deleted");
		expect(await rejection(guest.getSummary(guestId))).toBe("user_deleted");
		expect((await userProgress(accountId).getSummary(accountId)).totals.attempts).toBe(1);
		// No alarm is left to run on it.
		expect(await runInDurableObject(guest, (_instance, state) => state.storage.getAlarm())).toBeNull();
	});

	it("a moved guest whose tombstone is not written yet refuses late requests, then deletes itself", async () => {
		const guestId = `guest-${crypto.randomUUID()}`;
		const accountId = `account-${crypto.randomUUID()}`;
		await recordAt(guestId, perfectLesson(), Date.now());
		const guest = userProgress(guestId);
		// The move without its last step (retireLinkedGuest), as when its erase fails and is left to
		// the purge queue.
		const move = await guest.exportForMove(accountId);
		if ("error" in move) throw new Error(move.error);
		await userProgress(accountId).importData(move.dump, Date.now(), accountId, { guestId, token: move.token });
		expect(await guest.finishMove(move.token, accountId)).toBe(true);
		// A request already signed in as the guest: refused (401 session_moved), not a new guest.
		const scored = scoreRequest(perfectLesson(), Date.now());
		if ("error" in scored) throw new Error(scored.error);
		expect(await guest.recordAttempt(guestId, scored.attempt, Date.now())).toEqual({ error: "moved" });
		expect(await guest.saveProfile(guestId, {} as Profile)).toEqual({ error: "moved" });
		expect(await guest.setDisplayName(guestId, "ผึ้งมาช้า")).toEqual({ error: "moved" });
		expect(await guest.erase({ keepRanking: true })).toEqual({ error: "moved" });
		expect((await guest.getSummary(guestId)).totals.attempts).toBe(0);
		expect((await userProgress(accountId).getSummary(accountId)).totals.attempts).toBe(1);
		// A late send with nothing to do keeps the clean-up alarm.
		await guest.flushRanking();
		expect(await runInDurableObject(guest, (_instance, state) => state.storage.getAlarm())).not.toBeNull();
		// A day later the object deletes itself.
		expect(await runDurableObjectAlarm(guest)).toBe(true);
		const tables = await runInDurableObject(guest, (_instance, state) =>
			state.storage.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'meta'`).one().n,
		);
		expect(tables).toBe(0);
	});

	it("a guest being moved refuses new sets until the move ends", async () => {
		const guest = await signInGuest();
		const { id: guestId } = await guest.me();
		const stampedBefore = Date.now() - 1_000; // the Worker stamped it before the snapshot
		const move = await userProgress(guestId).exportForMove(`account-${crypto.randomUUID()}`);
		if ("error" in move) throw new Error(move.error);
		const scored = scoreRequest(perfectLesson(), stampedBefore);
		if ("error" in scored) throw new Error(scored.error);
		expect(await userProgress(guestId).recordAttempt(guestId, scored.attempt, stampedBefore)).toEqual({ error: "moved" });
		const refused = await guest.post("/api/attempts", perfectLesson());
		expect(refused.status).toBe(401);
		expect(refused.body).toEqual({ error: "session_moved" });
		expect((await guest.put("/api/display-name", { name: "Bee Keen" })).status).toBe(401);
		const reset = await guest.post("/api/progress/reset");
		expect(reset.status).toBe(401);
		expect(reset.body).toEqual({ error: "session_moved" });
		await userProgress(guestId).endMove(move.token);
		await guest.record(perfectLesson());
		expect(await myBoard(guest)).toMatchObject({ xp: LESSON_XP });
	});
});

describe("delete my account, download my data", () => {
	it("deleting an account takes it off this week's board; last week's settled board keeps the XP under the nickname", async () => {
		const week = "2031-W38";
		const previous = previousWeekId(week);
		const at = quietWednesday(week);
		const userId = `account-${crypto.randomUUID()}`;
		const progress = userProgress(userId);
		expect(await progress.setDisplayName(userId, "ผึ้งตัวจริง", quietWednesday(previous))).not.toHaveProperty("error");
		await recordAt(userId, perfectLesson(), quietWednesday(previous));
		await recordAt(userId, perfectLesson(), at);
		await progress.flushRanking();
		expect((await leaderboard(week).standings(week, userId)).me).toMatchObject({ xp: LESSON_XP, name: "ผึ้งตัวจริง" });
		expect((await leaderboard(previous).standings(previous, userId)).me).toMatchObject({ xp: LESSON_XP, name: "ผึ้งตัวจริง" });

		await progress.eraseDeleted(at);
		expect((await leaderboard(week).standings(week, userId)).me).toBeNull();
		expect((await leaderboard(previous).standings(previous, userId)).me).toMatchObject({ xp: LESSON_XP, name: nicknameFor(userId) });
		// A delta or rename still on its way does not bring the row or the name back.
		expect(await leaderboard(week).addXp(week, { id: "late", userId, name: "ผึ้งตัวจริง", xp: 10, at }, at)).toEqual({ applied: false });
		await leaderboard(previous).rename(previous, userId, "ผึ้งตัวจริง", 99);
		expect((await leaderboard(previous).standings(previous, userId)).me?.name).toBe(nicknameFor(userId));
	});

	it("a learner who never earned ranked XP or chose a name is deleted without calling a board", async () => {
		const userId = `account-${crypto.randomUUID()}`;
		const progress = userProgress(userId);
		await progress.saveProfile(userId, validProfile as Profile);
		const week = "2031-W39";
		await breakBoard(week, true);
		try {
			await progress.eraseDeleted(quietWednesday(week));
		} finally {
			await breakBoard(week, false);
		}
		expect(await rejection(progress.getSummary(userId))).toBe("user_deleted");
	});

	it("the data export carries the learner's name, ranked XP and the sets that counted", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		const lesson = perfectLesson();
		await guest.record(lesson);
		expect((await guest.put("/api/display-name", { name: "ผึ้งส่งออก" })).status).toBe(200);
		await ranking(guest); // sends what is queued
		const res = await guest.get<DataExport>(`/api/account/export?userId=${encodeURIComponent(id)}`);
		expect(res.status, JSON.stringify(res.body)).toBe(200);
		const today = bangkokDay(Date.now());
		expect(res.body.ranking).toEqual({
			displayName: "ผึ้งส่งออก",
			nickname: nicknameFor(id),
			days: [{ day: today, xp: LESSON_XP }],
			attempts: [{ id: lesson.id, day: today, kind: "lesson", setId: "ana-u1", xp: LESSON_XP }],
			mocksTaken: [],
			pending: [],
		});
	});
});

describe("the board", () => {
	it("orders by XP, then by who reached it first", async () => {
		const week = "2031-W20";
		const board = leaderboard(week);
		await board.addXp(week, { id: "a1", userId: "a", name: "เอ", xp: 100, at: 2_000 });
		await board.addXp(week, { id: "b1", userId: "b", name: "บี", xp: 100, at: 1_000 });
		await board.addXp(week, { id: "c1", userId: "c", name: "ซี", xp: 90, at: 500 });
		await board.addXp(week, { id: "c2", userId: "c", name: "ซี", xp: 60, at: 3_000 });
		const s = await board.standings(week, "b");
		expect(s.players).toBe(3);
		expect(s.top).toEqual([
			{ rank: 1, name: "ซี", xp: 150, me: false },
			{ rank: 2, name: "บี", xp: 100, me: true },
			{ rank: 3, name: "เอ", xp: 100, me: false },
		]);
		expect(s.me).toEqual({ rank: 2, xp: 100, name: "บี" });
		expect((await board.standings(week, "nobody")).me).toBeNull();
	});

	it("gives your rank and XP when you are outside the top 50", async () => {
		const week = "2031-W21";
		const board = leaderboard(week);
		for (let i = 0; i < 60; i++) await board.addXp(week, { id: `x${i}`, userId: `u${i}`, name: `ผู้เล่น ${i}`, xp: 1_000 - i, at: i });
		await board.addXp(week, { id: "mine", userId: "me", name: "ฉันเอง", xp: 5, at: 1 });
		const s = await board.standings(week, "me");
		expect(s.top).toHaveLength(50);
		expect(s.top.some((r) => r.me)).toBe(false);
		expect(s.me).toEqual({ rank: 61, xp: 5, name: "ฉันเอง" });
		expect(s.players).toBe(61);
	});

	it("takes no XP and no removals once the week has settled", async () => {
		const week = "2031-W23";
		const board = leaderboard(week);
		const end = weekRange(week).end;
		await board.addXp(week, { id: "s1", userId: "settle", name: "เซ็ต", xp: 30, at: 1 }, end - 1);
		// Queued before the end and sent during the settling hour: still counts.
		expect(await board.addXp(week, { id: "s2", userId: "settle", name: "เซ็ต", xp: 20, at: 2 }, end + RANKING_SETTLE_MS - 1)).toEqual({ applied: true });
		expect(await board.addXp(week, { id: "s3", userId: "settle", name: "เซ็ต", xp: 20, at: 3 }, end + RANKING_SETTLE_MS)).toEqual({
			applied: false,
			closed: true,
		});
		await board.removeUser(week, "settle", end + RANKING_SETTLE_MS);
		expect(await board.standings(week, "settle")).toMatchObject({ players: 1, me: { rank: 1, xp: 50 } });
		// A week long gone refuses XP outright.
		expect(await leaderboard("2020-W10").addXp("2020-W10", { id: "late", userId: "settle", name: "เซ็ต", xp: 5, at: 1 })).toEqual({
			applied: false,
			closed: true,
		});
	});

	it("moves a guest's week in one step, and leaves a settled week as it is", async () => {
		const week = "2031-W24";
		const board = leaderboard(week);
		const end = weekRange(week).end;
		await board.addXp(week, { id: "g1", userId: "guest-t", name: "เกสต์", xp: 60, at: 1 }, end - 1);
		const transfer = { id: "merge:guest-t:" + week, userId: "account-t", name: "บัญชี", xp: 60, at: 2, fromUserId: "guest-t" };
		// After settlement: refused, and the guest keeps the XP (it is not lost between the two).
		expect(await board.transfer(week, transfer, end + RANKING_SETTLE_MS)).toEqual({ applied: false, closed: true });
		// ... under the guest's generated nickname, not a name the person chose, also when a rename
		// the guest sent before the move arrives after it.
		expect((await board.standings(week, "guest-t")).me).toMatchObject({ xp: 60, name: nicknameFor("guest-t") });
		await board.rename(week, "guest-t", "ชื่อเดิม", 7);
		expect((await board.standings(week, "guest-t")).me).toMatchObject({ xp: 60, name: nicknameFor("guest-t") });
		expect((await board.standings(week, "account-t")).me).toBeNull();
		// Before it: the guest's row leaves and the account gets the XP, once.
		expect(await board.transfer(week, transfer, end - 1)).toEqual({ applied: true });
		expect(await board.transfer(week, transfer, end - 1)).toEqual({ applied: false });
		const s = await board.standings(week, "account-t");
		expect(s).toMatchObject({ players: 1, me: { rank: 1, xp: 60, name: "บัญชี" } });
		expect((await board.standings(week, "guest-t")).me).toBeNull();
		expect(await board.addXp(week, { id: "g2", userId: "guest-t", name: "เกสต์", xp: 5, at: 3 }, end - 1)).toEqual({ applied: false });
	});

	it("gives a guest's week to one account only", async () => {
		const week = "2031-W25";
		const board = leaderboard(week);
		await board.addXp(week, { id: "g1", userId: "guest-o", name: "เกสต์", xp: 60, at: 1 });
		const toA = { id: `merge:guest-o:${week}:1`, userId: "account-a", name: "เอ", xp: 60, at: 2, fromUserId: "guest-o" };
		expect(await board.transfer(week, toA)).toEqual({ applied: true });
		// The same guest's move to the same account again is fine; to another account it is not.
		expect(await board.transfer(week, { ...toA, id: `merge:guest-o:${week}:2`, xp: 0 })).toEqual({ applied: true });
		expect(await board.transfer(week, { ...toA, userId: "account-b", name: "บี" })).toEqual({ applied: false, taken: true });
		expect((await board.standings(week, "account-b")).me).toBeNull();
		expect(await board.standings(week, "account-a")).toMatchObject({ players: 1, me: { xp: 60 } });
		// A guest taken off without a move can still be moved once.
		await board.removeUser(week, "guest-p");
		const toB = { id: `merge:guest-p:${week}:1`, userId: "account-b", name: "บี", xp: 0, at: 3, fromUserId: "guest-p" };
		expect(await board.transfer(week, toB)).toEqual({ applied: true });
		expect(await board.transfer(week, { ...toB, userId: "account-a" })).toEqual({ applied: false, taken: true });
	});

	it("keeps a week for 5 weeks after it ends, then deletes it", async () => {
		const week = "2031-W22";
		const board = leaderboard(week);
		await board.addXp(week, { id: "r1", userId: "r", name: "อาร์", xp: 10, at: 1 });
		const alarm = await runInDurableObject(board, (_instance, state) => state.storage.getAlarm());
		expect(alarm).toBe(weekRange(week).end + 35 * DAY_MS);
		expect(await runDurableObjectAlarm(board)).toBe(true);
		const s = await board.standings(week, "r");
		expect(s).toEqual({ players: 0, top: [], me: null });
	});

	// Last in the file: it fills the current week's board.
	it("API: your place when 50 others are ahead of you", async () => {
		const week = weekIdOf(Date.now());
		const board = leaderboard(week);
		for (let i = 0; i < 55; i++) {
			await board.addXp(week, { id: `bulk-${i}`, userId: `bulk-user-${i}`, name: `ผึ้งเก่ง ${1000 + i}`, xp: 5_000 + i, at: i });
		}
		const guest = await signInGuest();
		await guest.record(perfectLesson());
		const { body } = await ranking(guest);
		expect(body.top).toHaveLength(50);
		expect(body.top.some((r) => r.me)).toBe(false);
		expect(body.me.inTop).toBe(false);
		expect(body.me.xp).toBe(LESSON_XP);
		expect(body.me.rank).toBeGreaterThan(55);
		expect(body.me.rank).toBeLessThanOrEqual(body.players);
		expect(JSON.stringify(body)).not.toContain("bulk-user");
	});

	it("computes ranks accurately with in-memory histogram across ties, >3500 XP overflow, and removals", async () => {
		const week = "2032-W15";
		const board = leaderboard(week);
		await board.addXp(week, { id: "ov1", userId: "ov-1", name: "โอเวอร์หนึ่ง", xp: 4000, at: 1 });
		await board.addXp(week, { id: "ov2", userId: "ov-2", name: "โอเวอร์สอง", xp: 4000, at: 2 });
		for (let i = 0; i < 52; i++) {
			// Tied clusters below 3500 so histogram + tie-break path and top50 eviction both run.
			const xp = 1000 - Math.floor(i / 2) * 10;
			await board.addXp(week, { id: `h-${i}`, userId: `h-${i}`, name: `h${i}`, xp, at: 100 + i });
		}
		expect((await board.standings(week, "ov-2")).me).toEqual({ rank: 2, xp: 4000, name: "โอเวอร์สอง" });
		const s52 = await board.standings(week, "h-51");
		expect(s52.players).toBe(54);
		expect(s52.top).toHaveLength(50);
		expect(s52.me?.rank).toBe(54);
		await board.removeUser(week, "ov-1");
		const afterRemove = await board.standings(week, "h-51");
		expect(afterRemove.players).toBe(53);
		expect(afterRemove.me?.rank).toBe(53);
		expect(afterRemove.top).toHaveLength(50);
		expect(afterRemove.top[0]?.name).toBe("โอเวอร์สอง");
	});
});
