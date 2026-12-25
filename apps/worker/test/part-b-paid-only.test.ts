import { KRU_R2_MANIFEST_KEY, type KruOpenAttemptResponse, type KruR2Manifest, type KruR2TrackShard, kruTrackKey } from "@beeready/shared";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { resetKruR2Cache } from "../src/kru/content-r2";
import { Client } from "./helpers";

// ภาค ข is for paid plans only (L, 2026-12-25): a trial account is refused on the server, a paid one opens it.
const TRACK = "b-test-teaching-001";
const SET = "b-teaching-99";
const KEYS = [KRU_R2_MANIFEST_KEY, kruTrackKey(TRACK)];

const shard: KruR2TrackShard = {
	version: "t",
	trackId: TRACK,
	partId: "b",
	subjectId: "b-teaching",
	questions: [1, 2, 3].map((n) => ({
		id: `${TRACK}-q00${n}`,
		subjectId: "b-teaching",
		topicId: "b-teaching-assessment",
		prompt: `ภาค ข ข้อ ${n}`,
		choices: ["ก", "ข", "ค", "ง"],
		answerIndex: 0,
		explanation: "x",
		difficulty: 3,
	})),
};

const manifest: KruR2Manifest = {
	version: "t",
	updatedAt: "2026-12-25T00:00:00Z",
	source: "test",
	totalQuestions: 3,
	flashcardCount: 0,
	tracks: [{ id: TRACK, key: kruTrackKey(TRACK), partId: "b", subjectId: "b-teaching", questionCount: 3 }],
	sets: [{ id: SET, partId: "b", kind: "subject", subjectId: "b-teaching", number: 99, title: "ฝึก ภาค ข", questionCount: 3, topicIds: [] }],
	setTracks: { [SET]: TRACK },
};

const PROFILE = { nickname: "มายด์", fullName: "", birthday: null, avatar: { id: "bee", color: "#F6B23E" }, notebook: { goal: "", why: "", affirmation: "" } };
let n = 0;

async function trialLearner(): Promise<{ client: Client; userId: string }> {
	const client = new Client();
	const res = await client.post("/api/auth/sign-up/email", { name: "มายด์", email: `partb-${Date.now()}-${n++}@example.com`, password: "correct horse 8" });
	expect(res.status, JSON.stringify(res.body)).toBe(200);
	const userId = res.body.user.id as string;
	expect((await client.put("/api/kru/profile", { ...PROFILE, expectUserId: userId })).status).toBe(200);
	return { client, userId };
}

async function pay(userId: string) {
	const now = Date.now();
	await env.DB.prepare(
		`INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at, revoked_at) VALUES (?, ?, 'month', 45, ?, ?, ?, NULL)`,
	).bind(`cs_partb_${userId}`, userId, now, now, now + 86_400_000).run();
}

beforeEach(async () => {
	await env.KRU_CONTENT_R2!.put(KRU_R2_MANIFEST_KEY, JSON.stringify(manifest));
	await env.KRU_CONTENT_R2!.put(kruTrackKey(TRACK), JSON.stringify(shard));
	resetKruR2Cache();
});

afterEach(async () => {
	await Promise.all(KEYS.map((k) => env.KRU_CONTENT_R2!.delete(k)));
	resetKruR2Cache();
});

describe("ภาค ข for paid plans only", () => {
	it("refuses a trial learner its sets, questions and flashcards, but still lists the sets", async () => {
		const { client } = await trialLearner();
		expect((await client.get(`/api/kru/sets/${SET}`)).body).toEqual({ error: "paid_only" });
		expect((await client.post(`/api/kru/sets/${SET}/start`, { timerOn: false })).body).toEqual({ error: "paid_only" });
		expect((await client.get("/api/kru/flashcards?part=b")).body).toEqual({ error: "paid_only" });
		expect((await client.post("/api/kru/mistakes/start", { partId: "b" })).body).toEqual({ error: "paid_only" });
		// The list still shows them (the app greys them out); ภาค ก stays open on the trial.
		expect((await client.get("/api/kru/sets?part=b")).status).toBe(200);
		expect((await client.post("/api/kru/sets/a-english-1/start", { timerOn: false })).status).toBe(201);
	});

	it("opens them to a paid learner", async () => {
		const { client, userId } = await trialLearner();
		await pay(userId);
		const set = await client.get<{ questions: { id: string }[] }>(`/api/kru/sets/${SET}`);
		expect(set.status).toBe(200);
		expect(set.body.questions.map((q) => q.id)).toEqual(shard.questions.map((q) => q.id));
		const start = await client.post<KruOpenAttemptResponse>(`/api/kru/sets/${SET}/start`, { timerOn: false });
		expect(start.status).toBe(201);
	});
});
