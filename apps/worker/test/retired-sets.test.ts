import { KRU_R2_MANIFEST_KEY, type KruR2Manifest, type KruR2TrackShard, kruTrackKey } from "@beeready/shared";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";

import { resetKruR2Cache, resolveSetContent, retiredFullSet } from "../src/kru/content-r2";

const TRACK = "a-v3-s003";
const KEYS = [KRU_R2_MANIFEST_KEY, kruTrackKey(TRACK)];

const shard: KruR2TrackShard = {
	version: "t",
	trackId: TRACK,
	partId: "a",
	subjectId: "a-analysis",
	questions: [1, 2].map((n) => ({
		id: `a-v3-s003-q00${n}`,
		subjectId: "a-analysis",
		topicId: "a-analysis-series",
		prompt: `ข้อ ${n}`,
		choices: ["ก", "ข", "ค", "ง"],
		answerIndex: 0,
		explanation: "x",
		difficulty: 1,
	})),
};

const manifest: KruR2Manifest = {
	version: "t",
	updatedAt: "2026-12-24T00:00:00Z",
	source: "test",
	totalQuestions: 2,
	flashcardCount: 0,
	// the set is not in `sets` (taken off the list), its track is still in the manifest
	tracks: [{ id: TRACK, key: kruTrackKey(TRACK), partId: "a", subjectId: "a-analysis", questionCount: 2 }],
	sets: [],
};

afterEach(async () => {
	await Promise.all(KEYS.map((k) => env.KRU_CONTENT_R2!.delete(k)));
	resetKruR2Cache();
});

describe("retired full sets", () => {
	it("knows the track of a-full-N from the pack naming", () => {
		expect(retiredFullSet(manifest, "a-full-3")?.track.id).toBe(TRACK);
		expect(retiredFullSet(manifest, "a-full-3")?.info).toMatchObject({ id: "a-full-3", kind: "full", number: 3 });
		expect(retiredFullSet(manifest, "a-full-1")).toBeNull();
		expect(retiredFullSet(manifest, "a-full-102")).toBeNull();
		expect(retiredFullSet(manifest, "a-full-4")).toBeNull();
	});
	it("still opens by id, with the questions it always had", async () => {
		await env.KRU_CONTENT_R2!.put(KRU_R2_MANIFEST_KEY, JSON.stringify(manifest));
		await env.KRU_CONTENT_R2!.put(kruTrackKey(TRACK), JSON.stringify(shard));
		resetKruR2Cache();
		const r = await resolveSetContent(env, "a-full-3");
		expect(r?.questions.map((q) => q.id)).toEqual(["a-v3-s003-q001", "a-v3-s003-q002"]);
		expect(r?.info.id).toBe("a-full-3");
		expect(await resolveSetContent(env, "a-full-4")).toBeUndefined();
	});
});
