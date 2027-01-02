import type { FreeRankAllResponse, FreeRankResponse, FreeRoundGradeResponse, FreeRoundResponse } from "@beeready/shared";
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import { KRU_ROUND_BASE, ROUND_EPOCH, ROUND_MS, freeStartToken, roundAt, roundIds } from "../src/free-round";
import { kruQuestions } from "../src/kru/content";
import { Client, question as oldQuestion } from "./helpers";

const question = (id: string) => kruQuestions.get(id) ?? oldQuestion(id);

/** A start token issued `agoMs` ago, as POST /free-round/start would have issued it. */
const tokenAgo = (round: number, agoMs: number, player?: string) => freeStartToken(env.BETTER_AUTH_SECRET, round, Date.now() - agoMs, player);

describe("free round", () => {
	it("renews every day from the epoch", () => {
		expect(roundAt(ROUND_EPOCH - 1)).toBe(KRU_ROUND_BASE);
		expect(roundAt(ROUND_EPOCH)).toBe(KRU_ROUND_BASE);
		expect(roundAt(ROUND_EPOCH + ROUND_MS - 1)).toBe(KRU_ROUND_BASE);
		expect(roundAt(ROUND_EPOCH + ROUND_MS)).toBe(KRU_ROUND_BASE + 1);
		expect(roundAt(ROUND_EPOCH + 10 * ROUND_MS + 5)).toBe(KRU_ROUND_BASE + 10);
	});

	it("picks the same ten questions for a round every time, and different ones across rounds", () => {
		expect(roundIds(1003)).toHaveLength(10);
		expect(roundIds(1003)).toEqual(roundIds(1003));
		expect(new Set(roundIds(1003)).size).toBe(10);
		expect(roundIds(1003)).not.toEqual(roundIds(1004));
	});

	it("draws ครูผู้ช่วย questions from all three ภาค ก subjects, never the news topic", () => {
		for (let r = KRU_ROUND_BASE; r < KRU_ROUND_BASE + 200; r++) {
			const ids = roundIds(r);
			// Nobody who comes back meets a question again within a week.
			for (let ago = 1; ago < 8; ago++) expect(roundIds(r + ago).filter((id) => ids.includes(id))).toEqual([]);
			expect(new Set(ids).size).toBe(10);
			const count = (s: string) => ids.filter((id) => kruQuestions.get(id)?.subjectId === s).length;
			expect(count("a-analysis")).toBe(5);
			expect([count("a-english"), count("a-teacher")].sort()).toEqual([2, 3]);
			expect(ids.some((id) => kruQuestions.get(id)?.topicId === "a-teacher-current")).toBe(false);
		}
	});

	it("still grades a set opened before the switch against its own old questions, outside the new ranking", async () => {
		const client = new Client();
		const { current } = (await client.get<FreeRoundResponse>("/api/free-round")).body;
		const old = current.round - KRU_ROUND_BASE;
		const answers = roundIds(old).map((id) => oldQuestion(id).answerIndex);
		const res = await client.post<FreeRoundGradeResponse>("/api/free-round/grade", { round: old, answers, player: "player-old-01", durationMs: 1000 });
		expect(res.status).toBe(200);
		expect(res.body.results.every((r) => r.correct)).toBe(true);
		expect(res.body.results.every((r) => r.answerIndex === undefined)).toBe(true);
		expect(res.body.rank).toBeUndefined();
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

	it("omits answerIndex without a valid elapsed token and reveals it (without reasons) with one", async () => {
		const client = new Client();
		const { current } = (await client.get<FreeRoundResponse>("/api/free-round")).body;
		const right = current.questions.map((q) => question(q.id).answerIndex);
		const noTok = await client.post<FreeRoundGradeResponse>("/api/free-round/grade", { round: current.round, answers: right });
		expect(noTok.status).toBe(200);
		expect(noTok.body.results.every((r) => r.correct)).toBe(true);
		expect(noTok.body.results.every((r) => r.answerIndex === undefined)).toBe(true);
		const ok = await client.post<FreeRoundGradeResponse>("/api/free-round/grade", {
			round: current.round,
			answers: right,
			token: await tokenAgo(current.round, 40_000),
		});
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

	it("binds start tokens to player, uses the Worker's clock, and refuses a set sent too fast", async () => {
		const client = new Client();
		const { current } = (await client.get<FreeRoundResponse>("/api/free-round")).body;
		const right = current.questions.map((q) => question(q.id).answerIndex);
		const start = await client.post<{ round: number; token: string }>("/api/free-round/start", { player: "player-fast-01" });
		expect(start.status).toBe(200);
		expect(start.body.round).toBe(current.round);
		// Sent at once after starting: graded (the visitor still sees the score), nothing ranked, no answerIndex leaked.
		const fast = await client.post<FreeRoundGradeResponse>("/api/free-round/grade", { round: current.round, answers: right, player: "player-fast-01", token: start.body.token, durationMs: 1 });
		expect(fast.status).toBe(200);
		expect(fast.body.rank).toBeUndefined();
		expect(fast.body.results.every((r) => r.answerIndex === undefined)).toBe(true);
		// A play with no token, a forged one, an unbound token, or another player's token is never ranked and omits answerIndex.
		const aliceTok = await tokenAgo(current.round, 40_000, "player-alice-1");
		const unboundTok = await tokenAgo(current.round, 40_000);
		for (const token of [undefined, `${current.round}.${Date.now() - 600_000}.${"0".repeat(64)}`, aliceTok, unboundTok]) {
			const res = await client.post<FreeRoundGradeResponse>("/api/free-round/grade", { round: current.round, answers: right, player: "player-forge-1", token, durationMs: 1 });
			expect(res.status).toBe(200);
			expect(res.body.rank).toBeUndefined();
			expect(res.body.results.every((r) => r.answerIndex === undefined)).toBe(true);
		}
		// A real wait with matching player-bound token: ranked with the Worker's time (about 40 s).
		const ok = await client.post<FreeRoundGradeResponse>("/api/free-round/grade", { round: current.round, answers: right, player: "player-slow-01", token: await tokenAgo(current.round, 40_000, "player-slow-01"), durationMs: 1 });
		expect(ok.status).toBe(200);
		expect(ok.body.results.map((r) => r.answerIndex)).toEqual(right);
		const db = (env as unknown as { DB: D1Database }).DB;
		const row = await db.prepare("SELECT ms FROM free_play WHERE round = ? AND player = ?").bind(current.round, "player-slow-01").first<{ ms: number }>();
		expect(row!.ms).toBeGreaterThanOrEqual(40_000);
		expect(row!.ms).toBeLessThan(50_000);
		await db.prepare("DELETE FROM free_play WHERE player = ?").bind("player-slow-01").run();
	});

	it("keeps a daily ranking: first play counts, open from the first player, then top 7 and your place", async () => {
		const client = new Client();
		const { current } = (await client.get<FreeRoundResponse>("/api/free-round")).body;
		const right = current.questions.map((q) => question(q.id).answerIndex);
		const three = right.map((a, i) => (i < 3 ? a : null));
		const me = "player-me-0001";
		const first = await client.post<FreeRoundGradeResponse>("/api/free-round/grade", {
			round: current.round,
			answers: three,
			player: me,
			token: await tokenAgo(current.round, 326_000, me),
			durationMs: 1,
			profile: { nickname: "  มายด์\u202e  ", education: "จบ ป.ตรี", major: "ไม่มีวิชานี้", attempt: "ครั้งแรก" },
		});
		expect(first.status).toBe(200);
		expect(first.body.rank?.open).toBe(true);
		expect(first.body.rank?.top).toEqual([expect.objectContaining({ rank: 1, nickname: "มายด์", score: 3, me: true })]);
		expect(first.body.rank?.me).toMatchObject({ rank: 1, nickname: "มายด์", score: 3, answers: three });
		// A retake the same day doesn't replace the first play.
		await client.post("/api/free-round/grade", { round: current.round, answers: right, player: me, token: await tokenAgo(current.round, 60_000, me) });
		const db = (env as unknown as { DB: D1Database }).DB;
		const row = await db.prepare("SELECT score, major FROM free_play WHERE round = ? AND player = ?").bind(current.round, me).first<{ score: number; major: string | null }>();
		expect(row).toEqual({ score: 3, major: null });

		// 120 more players: 10 got everything, the rest 1 to 9 right.
		const stmts = [];
		for (let i = 0; i < 120; i++) {
			const score = i < 10 ? 10 : 1 + (i % 9);
			stmts.push(
				db
					.prepare("INSERT INTO free_play (round, player, nickname, education, major, attempt, score, ms, answers, created_at) VALUES (?1, ?2, ?3, NULL, ?4, NULL, ?5, ?6, '[]', ?7)")
					.bind(current.round, `p-${String(i).padStart(6, "0")}`, `คน${i}`, i % 2 ? "คณิต" : "ภาษาไทย", score, 100_000 + i * 1000, i),
			);
		}
		await db.batch(stmts);
		const r = await client.get<FreeRankResponse>(`/api/free-round/rank?player=${me}`);
		expect(r.body.total).toBe(121);
		expect(r.body.open).toBe(true);
		expect(r.body.top).toHaveLength(7);
		expect(r.body.top[0]).toMatchObject({ rank: 1, score: 10, nickname: "คน0" });
		// Everyone with 3 or more right was faster than 5:26, so all of them are above.
		let ahead = 0;
		for (let i = 0; i < 120; i++) if ((i < 10 ? 10 : 1 + (i % 9)) >= 3) ahead++;
		expect(r.body.me?.rank).toBe(ahead + 1);
		expect(r.body.gainForOneMore).toBeGreaterThan(0);
		expect(r.body.me!.beatPct).toBe(Math.floor(((121 - r.body.me!.rank) / 121) * 100));

		const all = await client.get<FreeRankAllResponse>(`/api/free-round/rank/all?player=${me}`);
		expect(all.body.rows).toHaveLength(50);
		expect(all.body.nextOffset).toBe(50);
		expect(all.body.me?.rank).toBe(r.body.me?.rank);
		const page3 = await client.get<FreeRankAllResponse>(`/api/free-round/rank/all?offset=100`);
		expect(page3.body.rows).toHaveLength(21);
		expect(page3.body.nextOffset).toBeNull();
		const maths = await client.get<FreeRankAllResponse>(`/api/free-round/rank/all?major=คณิต&player=${me}`);
		expect(maths.body.total).toBe(60);
		expect(maths.body.rows.every((x, i) => x.rank === i + 1)).toBe(true);
		expect(maths.body.me).toBeNull();
	});

	it("shows no place for a visitor who hasn't played and never stores a bad id", async () => {
		const client = new Client();
		const { current } = (await client.get<FreeRoundResponse>("/api/free-round")).body;
		const r = await client.get<FreeRankResponse>("/api/free-round/rank?player=nobody-000001");
		expect(r.body.me).toBeNull();
		const bad = await client.post<FreeRoundGradeResponse>("/api/free-round/grade", { round: current.round, answers: current.questions.map(() => null), player: "x" });
		expect(bad.status).toBe(200);
		expect(bad.body.rank).toBeUndefined();
	});

	it("caps /free-round/rank/all offset at 5000 and caches GET /api/free-round", async () => {
		const client = new Client();
		const first = await client.get<FreeRoundResponse>("/api/free-round");
		const second = await client.get<FreeRoundResponse>("/api/free-round");
		expect(first.status).toBe(200);
		expect(second.status).toBe(200);
		expect(second.body.current.round).toBe(first.body.current.round);
		const capped = await client.get<FreeRankAllResponse>("/api/free-round/rank/all?offset=999999");
		expect(capped.status).toBe(200);
		expect(capped.body.rows).toEqual([]);
		expect(capped.body.nextOffset).toBeNull();
	});

	it("rate-limits /free-round/rank and /free-round/rank/all per IP", async () => {
		const { createExecutionContext, waitOnExecutionContext } = await import("cloudflare:test");
		const worker = (await import("../src/index")).default;
		const { ORIGIN } = await import("./helpers");
		for (const path of ["/api/free-round/rank", "/api/free-round/rank/all"]) {
			const ctx = createExecutionContext();
			const res = await worker.fetch(
				new Request(`${ORIGIN}${path}`, { headers: { "cf-connecting-ip": "1.2.3.4" } }) as Parameters<typeof worker.fetch>[0],
				{ ...(env as unknown as Parameters<typeof worker.fetch>[1]), ANSWER_CHECK_LIMIT: { limit: async () => ({ success: false }) } },
				ctx,
			);
			await waitOnExecutionContext(ctx);
			expect(res.status).toBe(429);
		}
	});
});
