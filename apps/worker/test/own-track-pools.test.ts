import { KRU_R2_MANIFEST_KEY, type KruR2Manifest, type KruR2TrackShard, kruTrackKey } from "@beeready/shared";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";

import { resetKruR2Cache, resolveSetContent } from "../src/kru/content-r2";

const POOL = "b-major-01";
const OWN = "b-v1-major-01-005";
const KEYS = [KRU_R2_MANIFEST_KEY, kruTrackKey(POOL), kruTrackKey(OWN)];

function shard(trackId: string, n: number): KruR2TrackShard {
	return {
		version: "t",
		trackId,
		partId: "b",
		subjectId: "b-major",
		majorId: "major-01",
		questions: Array.from({ length: n }, (_, i) => ({
			id: `${trackId}-q${String(i + 1).padStart(3, "0")}`,
			subjectId: "b-major",
			topicId: "b-major-01",
			prompt: `${trackId} ข้อ ${i + 1}`,
			choices: ["ก", "ข", "ค", "ง"],
			answerIndex: 0,
			explanation: "x",
			difficulty: 3,
		})),
	};
}

const set = (id: string, number: number) => ({
	id,
	partId: "b" as const,
	kind: "subject" as const,
	subjectId: "b-major",
	majorId: "major-01" as const,
	number,
	title: id,
	questionCount: 3,
	topicIds: [],
});

const manifest: KruR2Manifest = {
	version: "t",
	updatedAt: "2026-12-25T00:00:00Z",
	source: "test",
	totalQuestions: 6,
	flashcardCount: 0,
	tracks: [
		{ id: POOL, key: kruTrackKey(POOL), partId: "b", subjectId: "b-major", majorId: "major-01", questionCount: 3 },
		{ id: OWN, key: kruTrackKey(OWN), partId: "b", subjectId: "b-major", majorId: "major-01", questionCount: 3 },
	],
	sets: [set("b-major-01-2", 2), set("b-major-01-5", 5)],
	setTracks: { "b-major-01-5": OWN },
};

afterEach(async () => {
	await Promise.all(KEYS.map((k) => env.KRU_CONTENT_R2!.delete(k)));
	resetKruR2Cache();
});

describe("sets with and without an own track", () => {
	it("keeps an older pooled set off a newer set's own track", async () => {
		await env.KRU_CONTENT_R2!.put(KRU_R2_MANIFEST_KEY, JSON.stringify(manifest));
		await env.KRU_CONTENT_R2!.put(kruTrackKey(POOL), JSON.stringify(shard(POOL, 3)));
		await env.KRU_CONTENT_R2!.put(kruTrackKey(OWN), JSON.stringify(shard(OWN, 3)));
		resetKruR2Cache();
		const old = await resolveSetContent(env, "b-major-01-2");
		expect(old?.questions.map((q) => q.id)).toEqual([`${POOL}-q001`, `${POOL}-q002`, `${POOL}-q003`]);
		const fresh = await resolveSetContent(env, "b-major-01-5");
		expect(fresh?.questions.map((q) => q.id)).toEqual([`${OWN}-q001`, `${OWN}-q002`, `${OWN}-q003`]);
	});
});
