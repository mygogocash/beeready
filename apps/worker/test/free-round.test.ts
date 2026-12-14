import type { FreeRoundCheckResponse, FreeRoundResponse } from "@beeready/shared";
import { describe, expect, it } from "vitest";

import { ROUND_EPOCH, ROUND_MS, roundAt, roundIds } from "../src/free-round";
import { Client, question } from "./helpers";

describe("free round", () => {
	it("renews every two days from the epoch", () => {
		expect(roundAt(ROUND_EPOCH - 1)).toBe(0);
		expect(roundAt(ROUND_EPOCH)).toBe(0);
		expect(roundAt(ROUND_EPOCH + ROUND_MS - 1)).toBe(0);
		expect(roundAt(ROUND_EPOCH + ROUND_MS)).toBe(1);
		expect(roundAt(ROUND_EPOCH + 10 * ROUND_MS + 5)).toBe(10);
	});

	it("picks the same five questions for a round every time, and different ones across rounds", () => {
		expect(roundIds(3)).toHaveLength(5);
		expect(roundIds(3)).toEqual(roundIds(3));
		expect(new Set(roundIds(3)).size).toBe(5);
		expect(roundIds(3)).not.toEqual(roundIds(4));
	});

	it("serves the current round with a countdown and no answers, signed out", async () => {
		const res = await new Client().get<FreeRoundResponse>("/api/free-round");
		expect(res.status).toBe(200);
		const { current, now } = res.body;
		expect(current.questions).toHaveLength(5);
		expect(current.endsAt - current.startsAt).toBe(ROUND_MS);
		expect(now).toBeGreaterThanOrEqual(current.startsAt);
		expect(now).toBeLessThan(current.endsAt);
		expect(JSON.stringify(res.body)).not.toMatch(/answerIndex|explanation/);
	});

	it("checks an answer on the server and reveals the เฉลย", async () => {
		const client = new Client();
		const { current } = (await client.get<FreeRoundResponse>("/api/free-round")).body;
		const q = current.questions[0]!;
		const right = question(q.id).answerIndex;
		const ok = await client.post<FreeRoundCheckResponse>("/api/free-round/check", { round: current.round, questionId: q.id, choice: right });
		expect(ok.status).toBe(200);
		expect(ok.body).toMatchObject({ correct: true, answerIndex: right });
		expect(ok.body.explanation.length).toBeGreaterThan(0);
		const wrong = await client.post<FreeRoundCheckResponse>("/api/free-round/check", { round: current.round, questionId: q.id, choice: (right + 1) % q.choices.length });
		expect(wrong.body.correct).toBe(false);
	});

	it("refuses questions outside the open rounds and bad choices", async () => {
		const client = new Client();
		const { current } = (await client.get<FreeRoundResponse>("/api/free-round")).body;
		const q = current.questions[0]!;
		const inRound = new Set(current.questions.map((x) => x.id));
		const outside = roundIds(current.round + 50).find((id) => !inRound.has(id))!;
		expect((await client.post("/api/free-round/check", { round: current.round, questionId: outside, choice: 0 })).status).toBe(404);
		expect((await client.post("/api/free-round/check", { round: current.round + 50, questionId: q.id, choice: 0 })).status).toBe(404);
		expect((await client.post("/api/free-round/check", { round: current.round, questionId: q.id, choice: 99 })).status).toBe(400);
		expect((await client.post("/api/free-round/check", { round: current.round, questionId: q.id })).status).toBe(400);
	});
});
