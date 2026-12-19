import type { FreeRoundGradeResponse, FreeRoundResponse } from "@beeready/shared";
import { describe, expect, it } from "vitest";

import { ROUND_EPOCH, ROUND_MS, roundAt, roundIds } from "../src/free-round";
import { Client, question } from "./helpers";

describe("free round", () => {
	it("renews every day from the epoch", () => {
		expect(roundAt(ROUND_EPOCH - 1)).toBe(0);
		expect(roundAt(ROUND_EPOCH)).toBe(0);
		expect(roundAt(ROUND_EPOCH + ROUND_MS - 1)).toBe(0);
		expect(roundAt(ROUND_EPOCH + ROUND_MS)).toBe(1);
		expect(roundAt(ROUND_EPOCH + 10 * ROUND_MS + 5)).toBe(10);
	});

	it("picks the same ten questions for a round every time, and different ones across rounds", () => {
		expect(roundIds(3)).toHaveLength(10);
		expect(roundIds(3)).toEqual(roundIds(3));
		expect(new Set(roundIds(3)).size).toBe(10);
		expect(roundIds(3)).not.toEqual(roundIds(4));
	});

	it("serves the current round with a countdown and no answers, signed out", async () => {
		const res = await new Client().get<FreeRoundResponse>("/api/free-round");
		expect(res.status).toBe(200);
		const { current, now } = res.body;
		expect(current.questions).toHaveLength(10);
		expect(current.endsAt - current.startsAt).toBe(ROUND_MS);
		expect(now).toBeGreaterThanOrEqual(current.startsAt);
		expect(now).toBeLessThan(current.endsAt);
		expect(JSON.stringify(res.body)).not.toMatch(/answerIndex|explanation/);
	});

	it("grades the whole set on the server and reveals the right answers but no reasons", async () => {
		const client = new Client();
		const { current } = (await client.get<FreeRoundResponse>("/api/free-round")).body;
		const right = current.questions.map((q) => question(q.id).answerIndex);
		const ok = await client.post<FreeRoundGradeResponse>("/api/free-round/grade", { round: current.round, answers: right });
		expect(ok.status).toBe(200);
		expect(ok.body.results.every((r) => r.correct)).toBe(true);
		expect(ok.body.results.map((r) => r.answerIndex)).toEqual(right);
		expect(JSON.stringify(ok.body)).not.toMatch(/explanation/);
		const none = await client.post<FreeRoundGradeResponse>("/api/free-round/grade", { round: current.round, answers: right.map(() => null) });
		expect(none.body.results.some((r) => r.correct)).toBe(false);
	});

	it("refuses closed rounds, wrong lengths and bad choices", async () => {
		const client = new Client();
		const { current } = (await client.get<FreeRoundResponse>("/api/free-round")).body;
		const zeros = current.questions.map(() => 0);
		expect((await client.post("/api/free-round/grade", { round: current.round + 50, answers: zeros })).status).toBe(404);
		expect((await client.post("/api/free-round/grade", { round: -1, answers: zeros })).status).toBe(404);
		expect((await client.post("/api/free-round/grade", { round: current.round, answers: [0] })).status).toBe(400);
		expect((await client.post("/api/free-round/grade", { round: current.round, answers: zeros.map(() => 99) })).status).toBe(400);
		expect((await client.post("/api/free-round/grade", { round: current.round })).status).toBe(400);
		const big = await client.request("POST", "/api/free-round/grade", undefined, {
			raw: JSON.stringify({ round: current.round, pad: "x".repeat(16 * 1024 + 10) }),
		});
		expect(big.status).toBe(413);
	});
});
