import type { AttemptRequest, ProgressSummary, RecordAttemptResponse } from "@beeready/shared";
import { bangkokDay } from "@beeready/shared";
import { describe, expect, it } from "vitest";

import { EXAM_ID, answersFor, attempt, exam, mock1Pack, question, signInGuest, unit, userProgress, validProfile } from "./helpers";

const DAY_MS = 86_400_000;
const UNIT = unit("ana-u1");
const UNIT_IDS = UNIT.questionIds;

describe("POST /api/attempts: lesson", () => {
	it("scores the lesson on the server from the answer key", async () => {
		expect(UNIT_IDS).toHaveLength(5);
		const guest = await signInGuest();
		const wrong = new Set([UNIT_IDS[2]!]);
		const req = attempt("lesson", "ana-u1", answersFor(UNIT_IDS, wrong));
		const res = await guest.post<RecordAttemptResponse>("/api/attempts", req);
		expect(res.status).toBe(201);
		expect(res.body.duplicate).toBe(false);

		// Expected values from the pack JSON.
		const topicId = question(UNIT_IDS[0]!).topicId;
		const subjectId = question(UNIT_IDS[0]!).subjectId;
		expect(UNIT_IDS.every((id) => question(id).topicId === topicId)).toBe(true);
		expect(res.body.attempt).toMatchObject({
			id: req.id,
			kind: "lesson",
			setId: "ana-u1",
			total: 5,
			correct: 4,
			pct: 80,
			xp: 40, // 10 per correct answer, no perfect bonus
			durationSec: 60,
			day: bangkokDay(req.finishedAt),
			byTopic: [{ topicId, subjectId, correct: 4, total: 5 }],
			bySubject: [{ subjectId, correct: 4, total: 5, pct: 80 }],
		});
		expect(res.body.summary).toMatchObject({
			xp: 40,
			totals: { questions: 5, correct: 4, seconds: 60, attempts: 1, mocks: 0 },
			topics: [{ topicId, subjectId, attempts: 5, correct: 4 }],
		});
		expect(await guest.progress()).toMatchObject({ xp: 40, totals: { attempts: 1, questions: 5, correct: 4 } });
	});

	it("gives the perfect-set bonus and ignores the client's claim of being right", async () => {
		const guest = await signInGuest();
		// The client sends extra fields claiming every answer is right; only choices count.
		const answers = answersFor(UNIT_IDS, new Set(UNIT_IDS)).map((a) => ({ ...a, correct: true }));
		const res = await guest.post<RecordAttemptResponse>("/api/attempts", attempt("lesson", "ana-u1", answers));
		expect(res.status).toBe(201);
		expect(res.body.attempt).toMatchObject({ correct: 0, pct: 0, xp: 0 });

		const perfect = await guest.post<RecordAttemptResponse>("/api/attempts", attempt("lesson", "ana-u1", answersFor(UNIT_IDS)));
		expect(perfect.body.attempt).toMatchObject({ correct: 5, pct: 100, xp: 60 }); // 50 + 10 bonus
	});

	it("counts unanswered questions as wrong", async () => {
		const guest = await signInGuest();
		const answers = answersFor(UNIT_IDS).map((a, i) => (i < 2 ? { ...a, choice: null } : a));
		const res = await guest.post<RecordAttemptResponse>("/api/attempts", attempt("lesson", "ana-u1", answers));
		expect(res.status).toBe(201);
		expect(res.body.attempt).toMatchObject({ total: 5, correct: 3, pct: 60, xp: 30 });
	});

	it("treats a resent attempt id as a duplicate and does not count it twice", async () => {
		const guest = await signInGuest();
		const req = attempt("lesson", "ana-u1", answersFor(UNIT_IDS));
		const first = await guest.post<RecordAttemptResponse>("/api/attempts", req);
		expect(first.status).toBe(201);
		const before = await guest.progress();

		const again = await guest.post<RecordAttemptResponse>("/api/attempts", req);
		expect(again.status).toBe(200);
		expect(again.body.duplicate).toBe(true);
		expect(again.body.attempt).toEqual(first.body.attempt);

		// Even with different answers under the same id, the stored attempt wins.
		const changed = await guest.post<RecordAttemptResponse>("/api/attempts", {
			...req,
			answers: answersFor(UNIT_IDS, new Set(UNIT_IDS)),
		});
		expect(changed.status).toBe(200);
		expect(changed.body.duplicate).toBe(true);
		expect(changed.body.attempt.correct).toBe(5);

		const after = await guest.progress();
		expect(after.xp).toBe(before.xp);
		expect(after.totals).toEqual(before.totals);
		expect(after.today).toEqual(before.today);
		expect(after.units).toEqual(before.units);
		expect(after.topics).toEqual(before.topics);
		expect(after.totals.attempts).toBe(1);
	});

	it.each<[string, (a: AttemptRequest) => unknown, string]>([
		["a question that is not in the unit", (a) => ({ ...a, answers: [...a.answers.slice(0, -1), { questionId: "ana-006", choice: 0 }] }), "question_not_in_set"],
		["a question that does not exist", (a) => ({ ...a, answers: [{ questionId: "nope-001", choice: 0 }] }), "question_not_in_set"],
		["a choice index past the last choice", (a) => ({ ...a, answers: a.answers.map((x, i) => (i === 0 ? { ...x, choice: 4 } : x)) }), "invalid_choice"],
		["a negative choice index", (a) => ({ ...a, answers: a.answers.map((x, i) => (i === 0 ? { ...x, choice: -1 } : x)) }), "invalid_choice"],
		["a fractional choice index", (a) => ({ ...a, answers: a.answers.map((x, i) => (i === 0 ? { ...x, choice: 1.5 } : x)) }), "invalid_choice"],
		["an unknown kind", (a) => ({ ...a, kind: "quiz" }), "invalid_kind"],
		["an unknown unit", (a) => ({ ...a, setId: "ana-u99" }), "invalid_set"],
		["a placement set other than \"placement\"", (a) => ({ ...a, kind: "placement", setId: "ana-u1" }), "invalid_set"],
		["an unknown mock", (a) => ({ ...a, kind: "mock", setId: "mock-9" }), "invalid_set"],
		["an exam that is not available", (a) => ({ ...a, examId: "ocsc-a-master" }), "invalid_exam"],
		["an id that is too short", (a) => ({ ...a, id: "abc" }), "invalid_id"],
		["no answers", (a) => ({ ...a, answers: [] }), "answers_empty"],
		// Review finding 1: a partial set used to score as a perfect one (1 of 5 right = 100%, 3 stars).
		["only part of the unit", (a) => ({ ...a, answers: a.answers.slice(0, 1) }), "answers_missing"],
		["all but one question of the unit", (a) => ({ ...a, answers: a.answers.slice(1) }), "answers_missing"],
		["a question answered twice", (a) => ({ ...a, answers: [a.answers[0], ...a.answers.slice(0, -1)] }), "answers_duplicate"],
		["answers that are not an array", (a) => ({ ...a, answers: "all of them" }), "invalid_answers"],
		["more answers than the unit has", (a) => ({ ...a, answers: Array.from({ length: 101 }, () => a.answers[0]) }), "answers_too_many"],
		["a body that is not an object", () => "lesson", "invalid_body"],
	])("rejects %s with 400", async (_label, mutate, error) => {
		const guest = await signInGuest();
		const res = await guest.post("/api/attempts", mutate(attempt("lesson", "ana-u1", answersFor(UNIT_IDS))));
		expect(res.status).toBe(400);
		expect(res.body).toEqual({ error });
		expect((await guest.progress()).totals.attempts).toBe(0);
	});

	it("rejects a body that is not JSON", async () => {
		const guest = await signInGuest();
		const res = await guest.request("POST", "/api/attempts", undefined, { raw: "{" });
		expect(res.status).toBe(400);
		expect(res.body).toEqual({ error: "invalid_body" });
	});
});

describe("POST /api/attempts: units, streak and today", () => {
	it("keeps each unit's best percentage and stars", async () => {
		const guest = await signInGuest();
		const [a, b, c] = UNIT_IDS;
		// 3/5 = 60% (1 star), then 5/5 = 100% (3 stars), then 2/5 = 40%: the best result stays.
		await guest.record(attempt("lesson", "ana-u1", answersFor(UNIT_IDS, new Set([a!, b!]))));
		expect((await guest.progress()).units["ana-u1"]).toEqual({ unitId: "ana-u1", bestPct: 60, stars: 1, attempts: 1 });

		await guest.record(attempt("lesson", "ana-u1", answersFor(UNIT_IDS)));
		expect((await guest.progress()).units["ana-u1"]).toEqual({ unitId: "ana-u1", bestPct: 100, stars: 3, attempts: 2 });

		await guest.record(attempt("lesson", "ana-u1", answersFor(UNIT_IDS, new Set([a!, b!, c!]))));
		const p = await guest.progress();
		expect(p.units["ana-u1"]).toEqual({ unitId: "ana-u1", bestPct: 100, stars: 3, attempts: 3 });
		expect(p.topics).toEqual([{ topicId: "analytic.series", subjectId: "analytic", attempts: 15, correct: 10 }]);

		// A second unit has its own entry.
		await guest.record(attempt("lesson", "ana-u2", answersFor(unit("ana-u2").questionIds, new Set(unit("ana-u2").questionIds.slice(0, 1)))));
		expect((await guest.progress()).units["ana-u2"]).toEqual({ unitId: "ana-u2", bestPct: 80, stars: 2, attempts: 1 });
	});

	it("updates today's counts and the streak", async () => {
		const guest = await signInGuest();
		const now = Date.now();
		const today = bangkokDay(now);

		// Finished yesterday (sent late from an offline queue): counts for yesterday.
		const yesterday = now - DAY_MS;
		const late = await guest.record(
			attempt("lesson", "ana-u1", answersFor(UNIT_IDS), { startedAt: yesterday - 60_000, finishedAt: yesterday }),
		);
		expect(late.attempt.day).toBe(bangkokDay(yesterday));
		let p = await guest.progress();
		expect(p.today).toEqual({ day: today, questions: 0, correct: 0, xp: 0 });
		expect(p.streak).toEqual({ current: 1, longest: 1, practisedToday: false, atRisk: true });

		await guest.record(attempt("lesson", "ana-u2", answersFor(unit("ana-u2").questionIds, new Set(unit("ana-u2").questionIds.slice(0, 2)))));
		p = await guest.progress();
		expect(p.today).toEqual({ day: today, questions: 5, correct: 3, xp: 30 });
		expect(p.streak).toEqual({ current: 2, longest: 2, practisedToday: true, atRisk: false });

		await guest.record(attempt("lesson", "ana-u1", answersFor(UNIT_IDS)));
		p = await guest.progress();
		expect(p.today).toEqual({ day: today, questions: 10, correct: 8, xp: 90 });
		expect(p.streak.current).toBe(2);
		expect(p.xp).toBe(60 + 30 + 60);
	});

	it("clamps finishedAt: future times count as now, very old ones as 7 days ago", async () => {
		const guest = await signInGuest();
		const now = Date.now();
		const future = await guest.record(attempt("lesson", "ana-u1", answersFor(UNIT_IDS), { startedAt: now, finishedAt: now + 30 * DAY_MS }));
		expect(future.attempt.day).toBe(bangkokDay(now));
		const old = await guest.record(attempt("lesson", "ana-u1", answersFor(UNIT_IDS), { startedAt: 0, finishedAt: 1 }));
		expect(old.attempt.day).toBe(bangkokDay(now - 7 * DAY_MS));
		// Practice time is capped at 2 hours per set.
		expect(old.attempt.durationSec).toBe(2 * 3600);
	});
});

describe("POST /api/attempts: placement", () => {
	const placementIds = exam.placement!;
	const allUnlocked = Object.fromEntries(exam.subjects!.map((s) => [s.id, s.units.length - 1]));

	it("unlocks units in the saved profile", async () => {
		expect(placementIds).toHaveLength(10);
		const guest = await signInGuest();
		await guest.put("/api/profile", { ...validProfile, startMode: "placement" });

		const res = await guest.post<RecordAttemptResponse>("/api/attempts", attempt("placement", "placement", answersFor(placementIds)));
		expect(res.status).toBe(201);
		expect(res.body.attempt).toMatchObject({ kind: "placement", total: 10, correct: 10, pct: 100, xp: 50 });

		const p = await guest.progress();
		// A perfect placement unlocks every unit of each subject except the last.
		expect(allUnlocked).toEqual({ analytic: 5, english: 3, civil: 4 });
		expect(p.profile).toMatchObject({ ...validProfile, startMode: "placement", unlocked: allUnlocked, placementPct: 100 });
		// Placement is not a lesson: no unit results.
		expect(p.units).toEqual({});

		// A later profile save from a device without the unlocks does not take them away.
		await guest.put("/api/profile", { ...validProfile, dailyGoal: 30, unlocked: { analytic: 1 } });
		expect((await guest.progress()).profile).toMatchObject({ dailyGoal: 30, unlocked: allUnlocked });
	});

	it("creates a profile when there is none, and random answers unlock nothing", async () => {
		const guest = await signInGuest();
		const res = await guest.post("/api/attempts", attempt("placement", "placement", answersFor(placementIds, new Set(placementIds))));
		expect(res.status).toBe(201);
		const p = await guest.progress();
		expect(p.profile).toMatchObject({
			examId: EXAM_ID,
			examDate: null,
			startMode: "placement",
			dailyGoal: 10,
			placementPct: 0,
			unlocked: { analytic: 0, english: 0, civil: 0 },
		});
	});

	it("rejects a question that is not in the placement set", async () => {
		const guest = await signInGuest();
		const notPlacement = UNIT_IDS.find((id) => !placementIds.includes(id))!;
		const res = await guest.post("/api/attempts", attempt("placement", "placement", answersFor([placementIds[0]!, notPlacement])));
		expect(res.status).toBe(400);
		expect(res.body).toEqual({ error: "question_not_in_set" });
	});
});

describe("POST /api/attempts: mock exam", () => {
	it("records the mock and lists it in recentMocks", async () => {
		const ids = mock1Pack.questions.map((q) => q.id);
		expect(ids).toHaveLength(30);
		const wrong = new Set(ids.slice(0, 6));
		const guest = await signInGuest();
		const finishedAt = Date.now();
		const req = attempt("mock", "mock-1", answersFor(ids, wrong), { startedAt: finishedAt - 20 * 60_000, finishedAt });
		const res = await guest.post<RecordAttemptResponse>("/api/attempts", req);
		expect(res.status).toBe(201);

		const bySubject = new Map<string, { correct: number; total: number }>();
		for (const q of mock1Pack.questions) {
			const s = bySubject.get(q.subjectId) ?? { correct: 0, total: 0 };
			s.total += 1;
			if (!wrong.has(q.id)) s.correct += 1;
			bySubject.set(q.subjectId, s);
		}
		expect(res.body.attempt).toMatchObject({ kind: "mock", setId: "mock-1", total: 30, correct: 24, pct: 80, xp: 120, durationSec: 1200 });
		expect(res.body.attempt.bySubject).toEqual(
			[...bySubject].map(([subjectId, s]) => ({ subjectId, ...s, pct: Math.round((s.correct / s.total) * 100) })),
		);

		const p = await guest.progress();
		expect(p.totals).toMatchObject({ mocks: 1, attempts: 1, questions: 30, correct: 24 });
		expect(p.recentMocks).toHaveLength(1);
		expect(p.recentMocks[0]).toEqual(res.body.attempt);
		// Mock exams do not count as unit lessons.
		expect(p.units).toEqual({});
	});

	it("caps a mock's duration at its time limit plus a minute", async () => {
		const guest = await signInGuest();
		const ids = mock1Pack.questions.map((q) => q.id);
		const finishedAt = Date.now();
		const res = await guest.post<RecordAttemptResponse>(
			"/api/attempts",
			attempt("mock", "mock-1", answersFor(ids), { startedAt: finishedAt - 5 * 3_600_000, finishedAt }),
		);
		expect(res.body.attempt.durationSec).toBe(exam.mocks![0]!.minutes * 60 + 60);
	});

	it("lists the five most recent mocks, newest first", async () => {
		const guest = await signInGuest();
		const ids = mock1Pack.questions.map((q) => q.id);
		const now = Date.now();
		const sent: string[] = [];
		for (let i = 6; i >= 1; i--) {
			const a = attempt("mock", "mock-1", answersFor(ids), { startedAt: now - i * 3_600_000 - 600_000, finishedAt: now - i * 3_600_000 });
			sent.push(a.id);
			await guest.record(a);
		}
		const p = await guest.progress();
		expect(p.totals.mocks).toBe(6);
		expect(p.recentMocks.map((m) => m.id)).toEqual(sent.slice(1).reverse());
	});

	it("rejects a subject-pack question in a mock", async () => {
		const guest = await signInGuest();
		const res = await guest.post("/api/attempts", attempt("mock", "mock-1", answersFor([mock1Pack.questions[0]!.id, UNIT_IDS[0]!])));
		expect(res.status).toBe(400);
		expect(res.body).toEqual({ error: "question_not_in_set" });
	});
});

describe("POST /api/attempts: drill", () => {
	it("accepts practice questions from any subject pack, without unit results", async () => {
		const guest = await signInGuest();
		const ids = ["ana-001", "eng-001", "civ-001"];
		const res = await guest.post<RecordAttemptResponse>("/api/attempts", attempt("drill", "drill", answersFor(ids)));
		expect(res.status).toBe(201);
		expect(res.body.attempt).toMatchObject({ kind: "drill", total: 3, correct: 3, xp: 30 });
		expect(res.body.attempt.bySubject.map((s) => s.subjectId)).toEqual(["analytic", "english", "civil"]);
		expect((await guest.progress()).units).toEqual({});
	});

	it("rejects mock questions in a drill", async () => {
		const guest = await signInGuest();
		const res = await guest.post("/api/attempts", attempt("drill", "drill", answersFor([mock1Pack.questions[0]!.id])));
		expect(res.status).toBe(400);
		expect(res.body).toEqual({ error: "question_not_in_set" });
	});
});

describe("POST /api/reports", () => {
	it("accepts a valid report with 201 and stores it in the user's object", async () => {
		const guest = await signInGuest();
		const res = await guest.post("/api/reports", { questionId: "ana-001", reason: "wrong-answer", note: "x".repeat(600) });
		expect(res.status).toBe(201);
		const { id } = await guest.me();
		expect(res.body).toEqual({ ok: true, userId: id });
		const dump = await userProgress(id).exportData();
		expect(dump.reports).toHaveLength(1);
		expect(dump.reports[0]).toMatchObject({ question_id: "ana-001", reason: "wrong-answer" });
		expect(dump.reports[0]!.note).toHaveLength(500);
	});

	it.each(["unclear", "typo", "other"])("accepts reason %s without a note", async (reason) => {
		const guest = await signInGuest();
		expect((await guest.post("/api/reports", { questionId: "eng-001", reason })).status).toBe(201);
	});

	it.each<[string, unknown]>([
		["an unknown reason", { questionId: "ana-001", reason: "spam" }],
		["a missing reason", { questionId: "ana-001" }],
		["a missing questionId", { reason: "typo" }],
		["a questionId longer than 40 characters", { questionId: "q".repeat(41), reason: "typo" }],
		["null", null],
	])("rejects %s with 400", async (_label, body) => {
		const guest = await signInGuest();
		const res = await guest.post("/api/reports", body);
		expect(res.status).toBe(400);
		expect(res.body).toEqual({ error: "invalid_report" });
	});
});

describe("POST /api/progress/reset", () => {
	it("erases the user's progress, and the user can keep practising", async () => {
		const guest = await signInGuest();
		await guest.put("/api/profile", validProfile);
		await guest.record(attempt("lesson", "ana-u1", answersFor(UNIT_IDS)));

		const res = await guest.post("/api/progress/reset");
		expect(res.status).toBe(200);

		// Same object instance, right after deleteAll(): it must still answer.
		const after = await guest.get<ProgressSummary>("/api/progress");
		expect(after.status).toBe(200);
		expect(after.body).toMatchObject({ profile: null, xp: 0, units: {}, totals: { attempts: 0, questions: 0 } });

		await guest.record(attempt("lesson", "ana-u1", answersFor(UNIT_IDS)));
		expect((await guest.progress()).totals.attempts).toBe(1);
	});
});
