import { type AnswerInput, type CheckResponse, type ReviewItem, answerFieldPaths, toPublicPack } from "@beeready/shared";
import { describe, expect, it } from "vitest";

import { fixturePacks } from "./content-fixture";
import {
	Client,
	answersFor,
	attempt,
	exam,
	inOneRateLimitWindow,
	mock1Pack,
	practicePacks,
	question,
	signInGuest,
	unit,
	validProfile,
} from "./helpers";

const practiceIds = practicePacks.flatMap((p) => p.questions.map((q) => q.id));
const mockIds = mock1Pack.questions.map((q) => q.id);

function check(client: Client, q: string, c: number | string) {
	return client.get<CheckResponse>(`/api/check?q=${encodeURIComponent(q)}&c=${c}`);
}

/** Question IDs whose answer a JSON value reveals (any object with answerIndex or explanation). */
function revealedIds(value: unknown, out = new Set<string>()): Set<string> {
	if (Array.isArray(value)) for (const v of value) revealedIds(v, out);
	else if (value && typeof value === "object") {
		const o = value as Record<string, unknown>;
		if ("answerIndex" in o || "explanation" in o) out.add(String(o.questionId ?? o.id ?? "?"));
		for (const v of Object.values(o)) revealedIds(v, out);
	}
	return out;
}

describe("GET /api/check (practice feedback, one answer)", () => {
	it("needs a session", async () => {
		const res = await new Client().get("/api/check?q=ana-001&c=0");
		expect(res.status).toBe(401);
	});

	it("says whether the answer is right, with the right choice and the explanation", async () => {
		const guest = await signInGuest();
		const q = question("ana-001");
		const right = await check(guest, q.id, q.answerIndex);
		expect(right.status).toBe(200);
		expect(right.body).toEqual({
			questionId: q.id,
			choice: q.answerIndex,
			correct: true,
			answerIndex: q.answerIndex,
			explanation: q.explanation,
		});
		// Same answer for everyone and every time: the browser may keep it, a shared cache may not.
		expect(right.headers.get("cache-control")).toBe("private, max-age=3600");

		const wrongChoice = (q.answerIndex + 1) % q.choices.length;
		const wrong = await check(guest, q.id, wrongChoice);
		expect(wrong.body).toMatchObject({ choice: wrongChoice, correct: false, answerIndex: q.answerIndex });
	});

	it("checks every practice question and no mock-exam question", async () => {
		const guest = await signInGuest();
		for (const id of practiceIds.slice(0, 40)) {
			const res = await check(guest, id, 0);
			expect(res.status, id).toBe(200);
			expect(res.body.answerIndex, id).toBe(question(id).answerIndex);
		}
		const other = await signInGuest();
		for (const id of mockIds) {
			const res = await check(other, id, 0);
			expect(res.status, id).toBe(404);
			expect(res.body).toEqual({ error: "not_checkable" });
			expect(res.headers.get("cache-control")).toBe("private, no-store");
		}
	});

	it("rejects unknown questions and bad choices", async () => {
		const guest = await signInGuest();
		expect((await check(guest, "nope-001", 0)).status).toBe(404);
		expect((await guest.get("/api/check?c=0")).status).toBe(404);
		for (const c of ["4", "-1", "1.5", "abc", "", "001"]) {
			const res = await check(guest, "ana-001", c);
			expect(res.status, `c=${c}`).toBe(400);
			expect(res.body).toEqual({ error: "invalid_choice" });
		}
	});

	it("is rate-limited per user: 60 a minute, then 429 with Retry-After", async () => {
		await inOneRateLimitWindow(60, async () => {
			const guest = await signInGuest();
			for (let i = 0; i < 60; i++) expect((await check(guest, "ana-002", i % 4)).status, `check ${i + 1}`).toBe(200);
			const limited = await check(guest, "ana-002", 0);
			expect(limited.status).toBe(429);
			expect(limited.body).toEqual({ error: "too_many_checks" });
			expect(limited.headers.get("retry-after")).toBe("60");
			// Another user is not affected.
			expect((await check(await signInGuest(), "ana-002", 0)).status).toBe(200);
		});
	});
});

describe("server-scored sets reveal their answers only after submit", () => {
	it("a mock exam: the response carries the scored questions with answers and explanations", async () => {
		const guest = await signInGuest();
		await guest.put("/api/profile", validProfile);
		const wrong = new Set(mockIds.slice(0, 7));
		const answers: AnswerInput[] = answersFor(mockIds, wrong).map((a, i) => (i === 29 ? { ...a, choice: null } : a));
		const req = attempt("mock", "mock-1", answers);
		const res = await guest.post("/api/attempts", req);
		expect(res.status).toBe(201);
		expect(res.body.attempt).toMatchObject({ total: 30, correct: 22 });
		const review = res.body.review as ReviewItem[];
		expect(review.map((r) => r.questionId)).toEqual(mockIds);
		for (const [i, r] of review.entries()) {
			const q = question(r.questionId);
			expect(r).toEqual({
				questionId: q.id,
				subjectId: q.subjectId,
				topicId: q.topicId,
				choice: answers[i]!.choice,
				correct: answers[i]!.choice === q.answerIndex,
				timeMs: 5_000,
				answerIndex: q.answerIndex,
				explanation: q.explanation,
			});
		}

		// A retry of the same attempt (the response was lost) gets the same review, counted once.
		const again = await guest.post("/api/attempts", req);
		expect(again.status).toBe(200);
		expect(again.body.duplicate).toBe(true);
		expect(again.body.review).toEqual(review);
		expect((await guest.progress()).totals.mocks).toBe(1);
	});

	it("placement gets its review; lessons and drills (already checked one by one) do not", async () => {
		const guest = await signInGuest();
		const placement = await guest.post("/api/attempts", attempt("placement", "placement", answersFor(exam.placement!)));
		expect(placement.status).toBe(201);
		expect((placement.body.review as ReviewItem[]).map((r) => r.questionId)).toEqual(exam.placement);

		const lesson = await guest.post("/api/attempts", attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds)));
		expect(lesson.status).toBe(201);
		expect(lesson.body.review).toBeUndefined();
		const drill = await guest.post("/api/attempts", attempt("drill", "drill", answersFor(["eng-001", "civ-002"])));
		expect(drill.status).toBe(201);
		expect(drill.body.review).toBeUndefined();
	});
});

describe("no API response leaks the answer key", () => {
	it("each response reveals at most the answers of the one question or set it is about", async () => {
		const guest = await signInGuest();
		const seen: { call: string; revealed: Set<string>; allowed: Set<string> }[] = [];
		const record = (call: string, body: unknown, allowed: Iterable<string> = []) =>
			seen.push({ call, revealed: revealedIds(body), allowed: new Set(allowed) });

		record("GET /api/me", (await guest.get("/api/me")).body);
		record("GET /api/features", (await guest.get("/api/features")).body);
		record("PUT /api/profile", (await guest.put("/api/profile", validProfile)).body);
		record("GET /api/check", (await check(guest, "ana-003", 1)).body, ["ana-003"]);
		record("GET /api/check (mock)", (await check(guest, "m1-01", 1)).body);
		record("POST lesson", (await guest.post("/api/attempts", attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds)))).body);
		record("POST placement", (await guest.post("/api/attempts", attempt("placement", "placement", answersFor(exam.placement!)))).body, exam.placement);
		record("POST mock", (await guest.post("/api/attempts", attempt("mock", "mock-1", answersFor(mockIds)))).body, mockIds);
		record("POST report", (await guest.post("/api/reports", { questionId: "ana-003", reason: "unclear" })).body);
		record("GET /api/progress", (await guest.get("/api/progress")).body);
		record("GET /api/auth/get-session", (await guest.get("/api/auth/get-session")).body);
		record("GET unknown", (await guest.get("/api/packs/ocsc-a/analytic.v2.json")).body);

		for (const { call, revealed, allowed } of seen) {
			expect([...revealed].filter((id) => !allowed.has(id)), call).toEqual([]);
		}
		// Across all of them, far from the whole key: one practice question, placement and one mock.
		const union = new Set(seen.flatMap((s) => [...s.revealed]));
		expect(union.size).toBe(1 + exam.placement!.length + mockIds.length);
	});

	it("the Worker scores against the same packs the browser gets, minus the answers", async () => {
		const client = new Client();
		const catalog = await client.get("/packs/catalog.json");
		expect(catalog.status).toBe(200);
		expect(answerFieldPaths(catalog.body)).toEqual([]);
		const paths = [...exam.subjects!.map((s) => s.pack), ...exam.mocks!.map((m) => m.pack)];
		expect(Object.keys(fixturePacks).sort()).toEqual([...paths].sort());
		for (const path of paths) {
			const served = await client.get(path);
			expect(served.status, path).toBe(200);
			expect(answerFieldPaths(served.body), path).toEqual([]);
			expect(served.body, path).toEqual(toPublicPack(fixturePacks[path]!));
		}
	});
});
