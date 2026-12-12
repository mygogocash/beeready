/**
 * The mistake-review queue: GET /api/review, review attempts (POST /api/attempts, kind "review"),
 * mock questions becoming checkable once revealed, the v2 → v3 backfill, idempotency and the
 * guest → account merge.
 */
import type { AnswerInput, AttemptRequest, ProgressSummary, RecordAttemptResponse, ReviewQueueResponse } from "@beeready/shared";
import { addDays, bangkokDay } from "@beeready/shared";
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import { mockPrint, questionPrint } from "../src/content";
import { scoreRequest } from "../src/index";
import { Client, EXAM_ID, answersFor, attempt, exam, mock1Pack, question, signInGuest, unit, userProgress } from "./helpers";

const DAY_MS = 86_400_000;
const U1 = unit("ana-u1").questionIds;
const MOCK_IDS = mock1Pack.questions.map((q) => q.id);

function review(client: Client) {
	return client.get<ReviewQueueResponse>("/api/review");
}

async function queue(client: Client): Promise<ReviewQueueResponse> {
	const res = await review(client);
	expect(res.status).toBe(200);
	return res.body;
}

/** A wrong choice for a question (never its answer). */
function wrongChoice(id: string): number {
	const q = question(id);
	return (q.answerIndex + 1) % q.choices.length;
}

/** A review answer: right or wrong. */
function reviewAnswer(id: string, correct: boolean): AnswerInput {
	return { questionId: id, choice: correct ? question(id).answerIndex : wrongChoice(id), timeMs: 4_000 };
}

describe("GET /api/review", () => {
	it("needs a session", async () => {
		expect((await new Client().get("/api/review")).status).toBe(401);
	});

	it("is empty for a new user, and the summary carries the same counts", async () => {
		const guest = await signInGuest();
		const q = await queue(guest);
		expect(q).toEqual({
			today: bangkokDay(Date.now()),
			due: 0,
			dueIds: [],
			nextDueDay: null,
			queued: 0,
			learned: 0,
			questionIds: [],
			items: [],
		});
		expect((await guest.progress()).review).toEqual({ due: 0, dueIds: [], nextDueDay: null, queued: 0, learned: 0 });
		expect((await review(guest)).headers.get("cache-control")).toBe("private, no-store");
	});

	it("queues the wrong answers of a lesson, due today; right answers stay out", async () => {
		const guest = await signInGuest();
		const wrong = new Set([U1[1]!, U1[3]!]);
		const res = await guest.post<RecordAttemptResponse>("/api/attempts", attempt("lesson", "ana-u1", answersFor(U1, wrong)));
		expect(res.status).toBe(201);
		// The attempt's response already counts them, so the app can show the card at once.
		expect(res.body.summary.review).toEqual({ due: 2, dueIds: [U1[1], U1[3]], nextDueDay: null, queued: 2, learned: 0 });

		const q = await queue(guest);
		const today = bangkokDay(Date.now());
		expect(q.questionIds).toEqual([U1[1], U1[3]]);
		expect(q.items).toEqual([
			{ questionId: U1[1], step: 0, dueDay: today, learned: false },
			{ questionId: U1[3], step: 0, dueDay: today, learned: false },
		]);
		expect(q).toMatchObject({ due: 2, queued: 2, learned: 0, nextDueDay: null });
	});

	it("lists at most 20 due questions, oldest first, and counts them all", async () => {
		const stub = userProgress(`many-${crypto.randomUUID()}`);
		const ids = exam.subjects!.flatMap((s) => s.units.flatMap((u) => u.questionIds)).slice(0, 25);
		const now = Date.now();
		// Five drills of five wrong answers each, one a day over five days.
		for (let d = 0; d < 5; d++) {
			const at = now - (4 - d) * DAY_MS;
			const req = attempt("drill", "drill", answersFor(ids.slice(d * 5, d * 5 + 5), new Set(ids)), { startedAt: at - 60_000, finishedAt: at });
			const scored = scoreRequest(req, now);
			if ("error" in scored) throw new Error(scored.error);
			await stub.recordAttempt("many", scored.attempt, now);
		}
		const q = await stub.getReview("many", now);
		expect(q.due).toBe(25);
		expect(q.questionIds).toEqual(ids.slice(0, 20));
		expect(q.items[0]!.dueDay).toBe(bangkokDay(now - 4 * DAY_MS));
		// The summary lists every due question (the app's baseline for sets not uploaded yet).
		expect(q.dueIds).toEqual(ids);
		expect((await stub.getSummary("many", now)).review.dueIds).toEqual(ids);
	});

	it("?ids= gives those questions' schedules, in any state; questions not in the queue are left out", async () => {
		const guest = await signInGuest();
		const [a, b, c] = [U1[0]!, U1[1]!, U1[2]!];
		await guest.record(attempt("lesson", "ana-u1", answersFor(U1, new Set([a, b]))));
		await guest.record(attempt("review", "review", [reviewAnswer(a, true)]));
		const today = bangkokDay(Date.now());
		const res = await guest.get<ReviewQueueResponse>(`/api/review?ids=${[c, a, b, "gone-001"].join(",")}`);
		expect(res.status).toBe(200);
		expect(res.body.items).toEqual([
			{ questionId: a, step: 1, dueDay: addDays(today, 1), learned: false },
			{ questionId: b, step: 0, dueDay: today, learned: false },
		]);
		// The rest of the response is the usual queue.
		expect(res.body).toMatchObject({ due: 1, dueIds: [b], questionIds: [b] });
	});

	it("?ids= must be distinct question-like IDs, at most 30", async () => {
		const guest = await signInGuest();
		const tooMany = Array.from({ length: 31 }, (_, i) => `ana-${String(i).padStart(3, "0")}`).join(",");
		for (const ids of ["", "ana-001,ana-001", "ana-001,<x>", "ana-001,,ana-002", tooMany]) {
			const res = await guest.get(`/api/review?ids=${encodeURIComponent(ids)}`);
			expect(res.status, ids).toBe(400);
			expect(res.body, ids).toEqual({ error: "invalid_ids" });
		}
	});
});

describe("mock exams and placement enter the queue only once scored", () => {
	it("a mock's wrong and unanswered questions: due after submit, and then checkable by that user only", async () => {
		const guest = await signInGuest();
		const wrong = MOCK_IDS[2]!;
		const blank = MOCK_IDS[5]!;
		const right = MOCK_IDS[0]!;

		// Before submitting, no mock question can be checked or reviewed.
		expect((await guest.get(`/api/check?q=${wrong}&c=0`)).status).toBe(404);
		const early = await guest.post("/api/attempts", attempt("review", "review", [reviewAnswer(wrong, true)]));
		expect(early.status).toBe(409);
		expect(early.body).toEqual({ error: "not_in_review" });

		const answers = answersFor(MOCK_IDS, new Set([wrong])).map((a) => (a.questionId === blank ? { ...a, choice: null } : a));
		const res = await guest.post<RecordAttemptResponse>("/api/attempts", attempt("mock", "mock-1", answers));
		expect(res.status).toBe(201);
		expect(res.body.review).toHaveLength(30);
		expect(res.body.summary.review).toMatchObject({ due: 2, queued: 2 });
		expect((await queue(guest)).questionIds).toEqual([wrong, blank]);

		// Now the user can get feedback on them, one at a time, like practice questions.
		const check = await guest.get(`/api/check?q=${wrong}&c=${question(wrong).answerIndex}`);
		expect(check.status).toBe(200);
		expect(check.body).toMatchObject({ questionId: wrong, correct: true, answerIndex: question(wrong).answerIndex });
		// Never kept by the browser: whether it may be answered depends on this account's queue, which a
		// sign-out or a reset changes, and the browser cache is not per account. Practice answers are.
		expect(check.headers.get("cache-control")).toBe("private, no-store");
		expect((await guest.get(`/api/check?q=${U1[0]}&c=0`)).headers.get("cache-control")).toBe("private, max-age=3600");
		expect((await guest.get(`/api/check?q=${blank}&c=0`)).status).toBe(200);
		// A mock question this user got right is not in the queue: still not checkable.
		expect((await guest.get(`/api/check?q=${right}&c=0`)).status).toBe(404);
		// Another user who has not taken the mock still cannot check any of them.
		const other = await signInGuest();
		expect((await other.get(`/api/check?q=${wrong}&c=0`)).status).toBe(404);
		expect((await other.post("/api/attempts", attempt("review", "review", [reviewAnswer(wrong, true)]))).status).toBe(409);
	});

	it("a mock question changed by a pack update under the same ID: out of the queue, not checkable, until a mock reveals the new version", async () => {
		const guest = await signInGuest();
		const { id: userId } = await guest.me();
		const [revised, kept] = [MOCK_IDS[3]!, MOCK_IDS[4]!];
		await guest.record(attempt("mock", "mock-1", answersFor(MOCK_IDS, new Set([revised, kept]))));
		expect((await queue(guest)).dueIds.sort()).toEqual([revised, kept].sort());
		expect((await guest.get(`/api/check?q=${revised}&c=0`)).status).toBe(200);

		// The row keeps the print of the version the mock revealed; the packs now hold another one.
		await runInDurableObject(userProgress(userId), (_i, state) => {
			state.storage.sql.exec(`UPDATE review SET print = 'an-earlier-version' WHERE question_id = ?`, revised);
		});
		const q = await queue(guest);
		expect(q).toMatchObject({ due: 1, dueIds: [kept], queued: 1, learned: 0, questionIds: [kept] });
		expect((await guest.get<ReviewQueueResponse>(`/api/review?ids=${revised},${kept}`)).body.items.map((i) => i.questionId)).toEqual([kept]);
		expect((await guest.get(`/api/check?q=${revised}&c=0`)).status).toBe(404);
		expect((await guest.get(`/api/check?q=${kept}&c=0`)).status).toBe(200);
		const early = await guest.post("/api/attempts", attempt("review", "review", [reviewAnswer(revised, true)]));
		expect(early.status).toBe(409);
		expect(early.body).toEqual({ error: "not_in_review" });

		// Right in a new mock: still out (the earlier mistake was on another version).
		await guest.record(attempt("mock", "mock-1", answersFor(MOCK_IDS, new Set([kept]))));
		expect((await guest.get(`/api/check?q=${revised}&c=0`)).status).toBe(404);
		// Wrong in a new mock: queued again from the version it revealed, and checkable.
		await guest.record(attempt("mock", "mock-1", answersFor(MOCK_IDS, new Set([revised, kept]))));
		expect((await queue(guest)).dueIds.sort()).toEqual([revised, kept].sort());
		expect((await guest.get(`/api/check?q=${revised}&c=0`)).status).toBe(200);
		expect((await guest.post("/api/attempts", attempt("review", "review", [reviewAnswer(revised, true)]))).status).toBe(201);
	});

	it("placement: wrong and skipped questions are queued", async () => {
		const guest = await signInGuest();
		const ids = exam.placement!;
		const answers = answersFor(ids, new Set([ids[0]!])).map((a, i) => (i === 1 ? { ...a, choice: null } : a));
		await guest.record(attempt("placement", "placement", answers));
		expect((await queue(guest)).questionIds).toEqual([ids[0], ids[1]]);
	});

	it("a rejected set (locked unit) queues nothing", async () => {
		const guest = await signInGuest();
		const u3 = unit("ana-u3").questionIds;
		const res = await guest.post("/api/attempts", attempt("lesson", "ana-u3", answersFor(u3, new Set(u3))));
		expect(res.status).toBe(409);
		expect((await queue(guest)).due).toBe(0);
	});
});

describe("POST /api/attempts: review", () => {
	it("a correct review moves a due question to tomorrow; a wrong one keeps it due today", async () => {
		const guest = await signInGuest();
		const [a, b] = [U1[0]!, U1[1]!];
		await guest.record(attempt("lesson", "ana-u1", answersFor(U1, new Set([a, b]))));

		const res = await guest.post<RecordAttemptResponse>("/api/attempts", attempt("review", "review", [reviewAnswer(a, true), reviewAnswer(b, false)]));
		expect(res.status).toBe(201);
		// Practice XP: 10 per correct answer. No answers in the response (they were checked one by one).
		expect(res.body.attempt).toMatchObject({ kind: "review", setId: "review", total: 2, correct: 1, xp: 10 });
		expect(res.body.review).toBeUndefined();
		const tomorrow = addDays(bangkokDay(Date.now()), 1);
		expect(res.body.summary.review).toEqual({ due: 1, dueIds: [b], nextDueDay: tomorrow, queued: 2, learned: 0 });

		const q = await queue(guest);
		expect(q.items).toEqual([{ questionId: b, step: 0, dueDay: bangkokDay(Date.now()), learned: false }]);
		// It counts as practice: today's questions, XP and topic stats.
		const p = await guest.progress();
		expect(p.today.questions).toBe(5 + 2);
		expect(p.totals.attempts).toBe(2);
	});

	it("three correct reviews on their due days: learned, out of the queue; a later mistake brings it back", async () => {
		const userId = `learn-${crypto.randomUUID()}`;
		const stub = userProgress(userId);
		const id = U1[0]!;
		const day0 = Date.now() - 10 * DAY_MS;

		const send = async (req: AttemptRequest, now: number) => {
			const scored = scoreRequest(req, now);
			if ("error" in scored) throw new Error(scored.error);
			const saved = await stub.recordAttempt(userId, scored.attempt, now);
			if ("error" in saved) throw new Error(saved.error);
			return saved;
		};
		const at = (ms: number) => ({ startedAt: ms - 60_000, finishedAt: ms });

		await send(attempt("drill", "drill", answersFor([id], new Set([id])), at(day0)), day0);
		let q = await stub.getReview(userId, day0);
		expect(q.items).toEqual([{ questionId: id, step: 0, dueDay: bangkokDay(day0), learned: false }]);

		// Day 0: correct → due day 1. Day 1: correct → due day 4. Day 4: correct → learned.
		const plan: [number, number, string | null][] = [
			[0, 1, addDays(bangkokDay(day0), 1)],
			[1, 2, addDays(bangkokDay(day0), 4)],
			[4, 3, null],
		];
		for (const [day, step, nextDue] of plan) {
			const now = day0 + day * DAY_MS;
			const saved = await send(attempt("review", "review", [reviewAnswer(id, true)], at(now)), now);
			q = await stub.getReview(userId, now);
			if (nextDue) {
				expect(saved.summary.review).toEqual({ due: 0, dueIds: [], nextDueDay: nextDue, queued: 1, learned: 0 });
				const row = await runInDurableObject(stub, (_i, state) =>
					state.storage.sql.exec<{ step: number }>(`SELECT step FROM review WHERE question_id = ?`, id).one(),
				);
				expect(row.step).toBe(step);
			} else {
				expect(saved.summary.review).toEqual({ due: 0, dueIds: [], nextDueDay: null, queued: 0, learned: 1 });
			}
		}
		// Never due again by itself.
		expect((await stub.getReview(userId, day0 + 60 * DAY_MS)).due).toBe(0);

		// A mistake in a later drill puts it back, due that day.
		const later = day0 + 9 * DAY_MS;
		const back = await send(attempt("drill", "drill", answersFor([id], new Set([id])), at(later)), later);
		expect(back.summary.review).toEqual({ due: 1, dueIds: [id], nextDueDay: null, queued: 1, learned: 0 });
	});

	it("a wrong review resets the steps; a correct review before the due day changes nothing", async () => {
		const userId = `reset-${crypto.randomUUID()}`;
		const stub = userProgress(userId);
		const id = U1[2]!;
		const day0 = Date.now() - 5 * DAY_MS;
		const send = async (answers: AnswerInput[], kind: "drill" | "review", ms: number) => {
			const scored = scoreRequest(attempt(kind, kind, answers, { startedAt: ms - 60_000, finishedAt: ms }), ms);
			if ("error" in scored) throw new Error(scored.error);
			return stub.recordAttempt(userId, scored.attempt, ms);
		};
		const items = async (ms: number) =>
			runInDurableObject(stub, (_i, state) =>
				state.storage.sql.exec<{ step: number; due_day: string }>(`SELECT step, due_day FROM review WHERE question_id = ?`, id).one(),
			);

		await send([reviewAnswer(id, false)], "drill", day0);
		await send([reviewAnswer(id, true)], "review", day0); // step 1, due day 1
		// Reviewed again the same day (early): no change.
		await send([reviewAnswer(id, true)], "review", day0 + 60_000);
		expect(await items(day0)).toEqual({ step: 1, due_day: addDays(bangkokDay(day0), 1) });
		await send([reviewAnswer(id, true)], "review", day0 + DAY_MS); // step 2, due day 4
		expect(await items(day0)).toEqual({ step: 2, due_day: addDays(bangkokDay(day0), 4) });
		// Wrong on day 2 (early, but a mistake always counts): back to step 0, due day 2.
		await send([reviewAnswer(id, false)], "review", day0 + 2 * DAY_MS);
		expect(await items(day0)).toEqual({ step: 0, due_day: addDays(bangkokDay(day0), 2) });
		expect((await stub.getReview(userId, day0 + 2 * DAY_MS)).questionIds).toEqual([id]);
	});

	it("is idempotent by attempt id: a resent review moves the schedule once", async () => {
		const guest = await signInGuest();
		const id = U1[4]!;
		await guest.record(attempt("lesson", "ana-u1", answersFor(U1, new Set([id]))));
		const req = attempt("review", "review", [reviewAnswer(id, true)]);
		const first = await guest.post<RecordAttemptResponse>("/api/attempts", req);
		expect(first.status).toBe(201);
		const after = await queue(guest);

		const again = await guest.post<RecordAttemptResponse>("/api/attempts", req);
		expect(again.status).toBe(200);
		expect(again.body.duplicate).toBe(true);
		expect(again.body.attempt).toEqual(first.body.attempt);
		// Same id with other answers: still the stored attempt, nothing reset.
		const changed = await guest.post<RecordAttemptResponse>("/api/attempts", { ...req, answers: [reviewAnswer(id, false)] });
		expect(changed.status).toBe(200);
		expect(changed.body.duplicate).toBe(true);
		expect(await queue(guest)).toEqual(after);
		const p = await guest.progress();
		expect(p.totals.attempts).toBe(2);
		expect(p.review).toMatchObject({ due: 0, queued: 1 });
	});

	it("an attempt sent late never undoes a newer review of the same question", async () => {
		const userId = `late-${crypto.randomUUID()}`;
		const stub = userProgress(userId);
		const id = U1[3]!;
		const now = Date.now();
		const send = async (kind: "drill" | "review", correct: boolean, ms: number) => {
			const scored = scoreRequest(attempt(kind, kind, [reviewAnswer(id, correct)], { startedAt: ms - 60_000, finishedAt: ms }), now);
			if ("error" in scored) throw new Error(scored.error);
			return stub.recordAttempt(userId, scored.attempt, now);
		};
		await send("drill", false, now - 2 * DAY_MS);
		await send("review", true, now - DAY_MS); // step 1
		// A drill finished before that review (queued offline on another device) arrives now.
		await send("drill", false, now - DAY_MS - 3_600_000);
		const q = await stub.getReview(userId, now);
		expect(q.items).toEqual([{ questionId: id, step: 1, dueDay: bangkokDay(now), learned: false }]);
	});

	it.each<[string, () => AttemptRequest, number, string]>([
		["a set id other than review", () => attempt("review", "drill", [reviewAnswer("ana-001", true)]), 400, "invalid_set"],
		["a question that does not exist", () => attempt("review", "review", [{ questionId: "nope-001", choice: 0 }]), 400, "question_not_in_set"],
		["a question twice", () => attempt("review", "review", [reviewAnswer("ana-001", true), reviewAnswer("ana-001", false)]), 400, "answers_duplicate"],
		["no answers", () => attempt("review", "review", []), 400, "answers_empty"],
		[
			"more than 30 questions",
			() => attempt("review", "review", exam.subjects!.flatMap((s) => s.units.flatMap((u) => u.questionIds)).slice(0, 31).map((id) => reviewAnswer(id, true))),
			400,
			"answers_too_many",
		],
		["a mock question that is not in the user's queue", () => attempt("review", "review", [reviewAnswer(MOCK_IDS[0]!, true)]), 409, "not_in_review"],
	])("rejects %s", async (_label, make, status, error) => {
		const guest = await signInGuest();
		const res = await guest.post("/api/attempts", make());
		expect(res.status).toBe(status);
		expect(res.body).toEqual({ error });
		expect((await guest.progress()).totals.attempts).toBe(0);
	});

	it("accepts a whole mock's mistakes (30 questions) after the mock, from its results page", async () => {
		const guest = await signInGuest();
		await guest.record(attempt("mock", "mock-1", MOCK_IDS.map((id) => ({ questionId: id, choice: null }))));
		expect((await queue(guest)).due).toBe(30);
		const res = await guest.post<RecordAttemptResponse>("/api/attempts", attempt("review", "review", MOCK_IDS.map((id) => reviewAnswer(id, true))));
		expect(res.status).toBe(201);
		expect(res.body.summary.review).toMatchObject({ due: 0, queued: 30 });
	});

	it("practice questions may be reviewed without being queued: a mistake queues them, a right answer does nothing", async () => {
		const guest = await signInGuest();
		await guest.record(attempt("review", "review", [reviewAnswer("eng-001", true), reviewAnswer("civ-001", false)]));
		expect((await queue(guest)).questionIds).toEqual(["civ-001"]);
	});

	it("reset erases the queue", async () => {
		const guest = await signInGuest();
		await guest.record(attempt("lesson", "ana-u1", answersFor(U1, new Set(U1))));
		expect((await queue(guest)).due).toBe(5);
		expect((await guest.post("/api/progress/reset")).status).toBe(200);
		expect((await queue(guest)).due).toBe(0);
		expect((await guest.progress()).review).toEqual({ due: 0, dueIds: [], nextDueDay: null, queued: 0, learned: 0 });
	});
});

describe("schema v3: backfill from earlier attempts", () => {
	/** Turns a user's object back into a version-2 one: no review table, schema_version 2. */
	async function downgradeToV2(userId: string) {
		await runInDurableObject(userProgress(userId), (instance, state) => {
			state.storage.sql.exec(`DROP TABLE review`);
			state.storage.sql.exec(`UPDATE meta SET value = '2' WHERE key = 'schema_version'`);
			(instance as unknown as { schemaReady: boolean }).schemaReady = false;
		});
	}

	it("queues the wrong answers of existing lessons, drills, placement and mocks, due now (mocks without a grant)", async () => {
		const guest = await signInGuest();
		const { id: userId } = await guest.me();
		await guest.record(attempt("lesson", "ana-u1", answersFor(U1, new Set([U1[0]!]))));
		await guest.record(attempt("drill", "drill", answersFor(["eng-001", "civ-002"], new Set(["civ-002"]))));
		const mockAnswers = answersFor(MOCK_IDS, new Set([MOCK_IDS[1]!])).map((a, i) => (i === 7 ? { ...a, choice: null } : a));
		await guest.record(attempt("mock", "mock-1", mockAnswers));
		// A later lesson gets U1[0] right: outside a review, that does not take it off the queue.
		await guest.record(attempt("lesson", "ana-u1", answersFor(U1)));
		const before = await queue(guest);

		await downgradeToV2(userId);
		const version = await runInDurableObject(userProgress(userId), (_i, state) =>
			state.storage.sql.exec<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema_version'`).one().value,
		);
		expect(version).toBe("2");

		const after = await queue(guest);
		// Practice, lesson, drill and placement mistakes come back as they were. Mock mistakes are
		// stored without a print: the version their mock revealed is not known, so they are neither
		// reviewed nor checkable until a new mock queues them.
		expect(before.questionIds.sort()).toEqual([U1[0]!, "civ-002", MOCK_IDS[1]!, MOCK_IDS[7]!].sort());
		expect(after.questionIds.sort()).toEqual([U1[0]!, "civ-002"].sort());
		expect(after).toMatchObject({ due: 2, queued: 2, learned: 0, nextDueDay: null });
		const migrated = await runInDurableObject(userProgress(userId), (_i, state) => ({
			version: state.storage.sql.exec<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema_version'`).one().value,
			mockRows: state.storage.sql
				.exec<{ question_id: string; print: string | null }>(`SELECT question_id, print FROM review WHERE question_id LIKE 'm1-%' ORDER BY question_id`)
				.toArray(),
		}));
		expect(migrated.version).toBe("3");
		expect(migrated.mockRows).toEqual([MOCK_IDS[1]!, MOCK_IDS[7]!].sort().map((id) => ({ question_id: id, print: null })));
		expect((await guest.get(`/api/check?q=${MOCK_IDS[1]}&c=0`)).status).toBe(404);
		expect((await guest.post("/api/attempts", attempt("review", "review", [reviewAnswer(MOCK_IDS[1]!, true)]))).status).toBe(409);
		// A new mock with it wrong queues it again, from the version that mock revealed.
		await guest.record(attempt("mock", "mock-1", answersFor(MOCK_IDS, new Set([MOCK_IDS[1]!]))));
		expect((await queue(guest)).questionIds).toContain(MOCK_IDS[1]);
		expect((await guest.get(`/api/check?q=${MOCK_IDS[1]}&c=0`)).status).toBe(200);
	});

	it("an attempt sent after the migration is scheduled on top of the backfill, once", async () => {
		const guest = await signInGuest();
		const { id: userId } = await guest.me();
		await guest.record(attempt("lesson", "ana-u1", answersFor(U1, new Set([U1[2]!]))));
		await downgradeToV2(userId);
		await guest.record(attempt("review", "review", [reviewAnswer(U1[2]!, true)]));
		const q = await queue(guest);
		expect(q).toMatchObject({ due: 0, queued: 1, nextDueDay: addDays(bangkokDay(Date.now()), 1) });
	});

	it("replays attempts after a rollback without losing an existing mock grant", async () => {
		const guest = await signInGuest();
		const { id: userId } = await guest.me();
		const stub = userProgress(userId);
		const [alreadyApplied, newerMistake, unversioned] = MOCK_IDS.slice(0, 3) as [string, string, string];
		const now = Date.now();
		const earlier = now - DAY_MS;
		await guest.record(attempt("mock", "mock-1", answersFor(MOCK_IDS, new Set([alreadyApplied, newerMistake])), {
			startedAt: earlier - 60_000,
			finishedAt: earlier,
		}));

		// The old Worker can save newer attempts but leaves the review rows untouched.
		const oldWorkerGuest = await signInGuest();
		await oldWorkerGuest.record(attempt("mock", "mock-1", answersFor(MOCK_IDS, new Set([newerMistake, unversioned])), {
			startedAt: now - 60_000,
			finishedAt: now,
		}));
		const { id: oldWorkerUserId } = await oldWorkerGuest.me();
		const dump = await userProgress(oldWorkerUserId).exportData();
		delete dump.review;
		await stub.importData(dump, now);
		await runInDurableObject(stub, (instance, state) => {
			state.storage.sql.exec(`UPDATE meta SET value = '2' WHERE key = 'schema_version'`);
			(instance as unknown as { schemaReady: boolean }).schemaReady = false;
		});

		const q = await stub.getReview(userId, now);
		expect(q.items).toEqual([
			{ questionId: alreadyApplied, step: 0, dueDay: bangkokDay(earlier), learned: false },
			{ questionId: newerMistake, step: 0, dueDay: bangkokDay(now), learned: false },
		]);
		expect((await guest.get(`/api/check?q=${alreadyApplied}&c=0`)).status).toBe(200);
		expect((await guest.get(`/api/check?q=${unversioned}&c=0`)).status).toBe(404);
	});

	it("migrates a version-1 object all the way: running totals and the review queue", async () => {
		const guest = await signInGuest();
		const { id: userId } = await guest.me();
		await guest.record(attempt("lesson", "ana-u1", answersFor(U1, new Set([U1[1]!]))));
		const before: ProgressSummary = await guest.progress();
		await runInDurableObject(userProgress(userId), (instance, state) => {
			state.storage.sql.exec(`DROP TABLE totals`);
			state.storage.sql.exec(`DROP TABLE review`);
			state.storage.sql.exec(`UPDATE meta SET value = '1' WHERE key = 'schema_version'`);
			(instance as unknown as { schemaReady: boolean }).schemaReady = false;
		});
		const after = await guest.progress();
		expect(after.totals).toEqual(before.totals);
		expect(after.review).toEqual({ due: 1, dueIds: [U1[1]], nextDueDay: null, queued: 1, learned: 0 });
	});

	it("attempts whose per-question detail was trimmed add nothing (only their aggregates remain)", async () => {
		const guest = await signInGuest();
		const { id: userId } = await guest.me();
		await guest.record(attempt("lesson", "ana-u1", answersFor(U1, new Set(U1))));
		await runInDurableObject(userProgress(userId), (_i, state) => {
			state.storage.sql.exec(`UPDATE attempts SET answers = '[]'`);
		});
		await downgradeToV2(userId);
		expect((await queue(guest)).due).toBe(0);
	});
});

describe("moving a guest's queue to an account", () => {
	it("imports the queue; per question the newer schedule wins; unknown questions are dropped", async () => {
		const guestId = `guest-${crypto.randomUUID()}`;
		const accountId = `account-${crypto.randomUUID()}`;
		const now = Date.now();
		const today = bangkokDay(now);
		const record = async (userId: string, req: AttemptRequest) => {
			const scored = scoreRequest(req, now);
			if ("error" in scored) throw new Error(scored.error);
			await userProgress(userId).recordAttempt(userId, scored.attempt, now);
		};
		const at = (ms: number) => ({ startedAt: ms - 60_000, finishedAt: ms });
		// The account reviewed ana-001 yesterday (step 1, due today); the guest got it wrong today.
		await record(accountId, attempt("drill", "drill", answersFor(["ana-001", "ana-002"], new Set(["ana-001", "ana-002"])), at(now - DAY_MS - 60_000)));
		await record(accountId, attempt("review", "review", [reviewAnswer("ana-001", true), reviewAnswer("ana-002", true)], at(now - DAY_MS)));
		await record(guestId, attempt("drill", "drill", answersFor(["ana-001", "eng-001"], new Set(["ana-001", "eng-001"])), at(now - 60_000)));

		const dump = await userProgress(guestId).exportData();
		dump.review!.push({ question_id: "gone-001", step: 0, due_day: today, learned: 0, last_at: now, print: null });
		await userProgress(accountId).importData(dump, now);
		const q = await userProgress(accountId).getReview(accountId, now);
		expect(q.items).toEqual([
			{ questionId: "ana-002", step: 1, dueDay: today, learned: false },
			{ questionId: "ana-001", step: 0, dueDay: today, learned: false },
			{ questionId: "eng-001", step: 0, dueDay: today, learned: false },
		]);
		// Importing again changes nothing.
		await userProgress(accountId).importData(dump, now);
		expect(await userProgress(accountId).getReview(accountId, now)).toEqual(q);
	});

	it.each(["guest", "account", "neither"])("uses the newest schedule and preserves a current print from %s", async (grantFrom) => {
		const guest = userProgress(`guest-${crypto.randomUUID()}`);
		const accountId = `account-${crypto.randomUUID()}`;
		const account = userProgress(accountId);
		const id = MOCK_IDS[0]!;
		const print = mockPrint(id)!;
		const now = Date.now();
		const today = bangkokDay(now);
		const dump = await guest.exportData();
		const newest = { question_id: id, step: 1, due_day: addDays(today, 1), learned: 0, last_at: now, print: null };
		const older = { question_id: id, step: 0, due_day: today, learned: 0, last_at: now - DAY_MS, print: null };
		const accountRow = grantFrom === "account" ? { ...older, print } : newest;
		const guestRow = grantFrom === "account" ? newest : { ...older, print: grantFrom === "guest" ? print : "stale-print" };

		await account.importData({ ...dump, review: [accountRow] }, now);
		await account.importData({ ...dump, review: [guestRow] }, now);
		await account.importData({ ...dump, review: [guestRow] }, now);
		expect((await account.exportData()).review).toEqual([{ ...newest, print: grantFrom === "neither" ? null : print }]);
		expect(await account.hasReviewed(id)).toBe(grantFrom !== "neither");
	});
});

describe("the summary lists the latest saved attempts", () => {
	it("newest saved first (whatever their finish times), once each, at most 50", async () => {
		const userId = `recent-${crypto.randomUUID()}`;
		const stub = userProgress(userId);
		const now = Date.now();
		const send = async (req: AttemptRequest) => {
			const scored = scoreRequest(req, now);
			if ("error" in scored) throw new Error(scored.error);
			return stub.recordAttempt(userId, scored.attempt, now);
		};
		const saved: string[] = [];
		for (let i = 0; i < 51; i++) {
			// The last one finished earliest (an upload from a device that was offline).
			const finishedAt = i === 50 ? now - 3 * DAY_MS : now - (50 - i) * 60_000;
			const req = attempt("drill", "drill", answersFor([U1[0]!], new Set()), { startedAt: finishedAt - 60_000, finishedAt });
			await send(req);
			saved.push(req.id);
		}
		const lastReq = attempt("drill", "drill", answersFor([U1[0]!], new Set()));
		const first = await send(lastReq);
		if ("error" in first) throw new Error(first.error);
		const ids = first.summary.recentAttemptIds;
		expect(ids).toHaveLength(50);
		expect(ids[0]).toBe(first.attempt.id);
		expect(ids[1]).toBe(saved[50]);
		expect(ids.slice(2)).toEqual(saved.slice(2, 50).reverse());
		// A resend (the response was lost) is a duplicate: listed once, still newest.
		const again = await send(lastReq);
		if ("error" in again) throw new Error(again.error);
		expect(again.duplicate).toBe(true);
		expect(again.summary.recentAttemptIds).toEqual(ids);
	});
});

describe("a mock question's print", () => {
	it("changes with what is asked or the answer, not with the explanation, the hint or the key order", () => {
		const q = question(MOCK_IDS[0]!);
		const print = questionPrint(q);
		expect(mockPrint(q.id)).toBe(print);
		expect(mockPrint(U1[0]!)).toBeUndefined();
		for (const changed of [
			{ ...q, answerIndex: (q.answerIndex + 1) % q.choices.length },
			{ ...q, choices: [...q.choices.slice(1), q.choices[0]!] },
			{ ...q, prompt: `${q.prompt} ` },
			{ ...q, passage: "อ่านข้อความต่อไปนี้" },
		]) {
			expect(questionPrint(changed)).not.toBe(print);
		}
		const reordered = Object.fromEntries(Object.entries(q).reverse()) as typeof q;
		expect(questionPrint({ ...reordered, explanation: "อธิบายใหม่", hint: "คำใบ้ใหม่" })).toBe(print);
	});
});

describe("the queue holds IDs and schedules only", () => {
	it("GET /api/review and the summary never carry an answer, an explanation or a mock question's print", async () => {
		const guest = await signInGuest();
		await guest.record(attempt("lesson", "ana-u1", answersFor(U1, new Set(U1))));
		await guest.record(attempt("mock", "mock-1", answersFor(MOCK_IDS, new Set([MOCK_IDS[0]!]))));
		const text = JSON.stringify([(await review(guest)).body, await guest.progress()]);
		expect(text).not.toMatch(/answerIndex|explanation|print/);
		for (const id of U1) expect(text).not.toContain(question(id).explanation);
		const { id: userId } = await guest.me();
		const columns = await runInDurableObject(userProgress(userId), (_i, state) =>
			state.storage.sql.exec<{ name: string }>(`SELECT name FROM pragma_table_info('review')`).toArray().map((c) => c.name),
		);
		expect(columns.sort()).toEqual(["due_day", "last_at", "learned", "print", "question_id", "step"]);
		expect(EXAM_ID).toBe("ocsc-a-bachelor");
	});
});
