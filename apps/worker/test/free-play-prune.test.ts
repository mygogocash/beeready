import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { FREE_PLAY_DAYS, pruneFreePlays } from "../src/free-round";

const DAY = 86_400_000;

async function put(round: number, player: string, createdAt: number) {
	await env.DB.prepare(
		`INSERT INTO free_play (round, player, nickname, education, major, attempt, score, ms, answers, created_at) VALUES (?1, ?2, 'ผึ้ง', NULL, NULL, NULL, 5, 60000, '[]', ?3)`,
	)
		.bind(round, player, createdAt)
		.run();
}

describe("free round rows are kept for 90 days", () => {
	it("deletes older rows, keeps newer ones, and honours the per-run limit", async () => {
		const now = Date.now();
		await env.DB.prepare(`DELETE FROM free_play WHERE round IN (990001, 990002)`).run();
		await put(990001, "old-a", now - (FREE_PLAY_DAYS + 1) * DAY);
		await put(990001, "old-b", now - (FREE_PLAY_DAYS + 30) * DAY);
		await put(990002, "new-a", now - (FREE_PLAY_DAYS - 1) * DAY);
		await put(990002, "new-b", now);
		expect(await pruneFreePlays(env.DB, now, 1)).toBe(1);
		expect(await pruneFreePlays(env.DB, now)).toBe(1);
		expect(await pruneFreePlays(env.DB, now)).toBe(0);
		const left = await env.DB.prepare(`SELECT player FROM free_play WHERE round IN (990001, 990002) ORDER BY player`).all<{ player: string }>();
		expect(left.results.map((r) => r.player)).toEqual(["new-a", "new-b"]);
		await env.DB.prepare(`DELETE FROM free_play WHERE round IN (990001, 990002)`).run();
	});
});
