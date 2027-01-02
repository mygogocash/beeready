import {
	KRU_R2_FLASHCARDS_KEY,
	KRU_R2_MANIFEST_KEY,
	type KruFlashcardsResponse,
	type KruOpenAttemptResponse,
	type KruR2FlashcardsFile,
	type KruR2LessonFile,
	type KruR2Manifest,
	type KruR2TrackShard,
	kruLessonKey,
	kruTrackKey,
} from "@beeready/shared";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { resetKruR2Cache } from "../src/kru/content-r2";
import { storeFor } from "../src/kru/routes";
import type { UserProgress } from "../src/progress-do";
import { Client } from "./helpers";

// ภาค ข is for paid plans only (L, 2026-12-25): a trial account is refused on the server, a paid one opens it.
const TRACK = "b-test-teaching-001";
const SET = "b-teaching-99";
const LESSON = "b-teaching-intro";
const KEYS = [KRU_R2_MANIFEST_KEY, kruTrackKey(TRACK), kruLessonKey(LESSON), KRU_R2_FLASHCARDS_KEY];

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

const lessonFile: KruR2LessonFile = {
	version: "t",
	lessonId: LESSON,
	updatedAt: "2026-12-25T00:00:00Z",
	doc: {
		id: LESSON,
		version: 1,
		title: "บทเรียน ภาค ข",
		subtitle: "ทดสอบ",
		sections: [{ id: "s1", title: "หัวข้อ", blocks: [{ type: "paragraph", text: "เนื้อหา" }] }],
		quiz: [`${TRACK}-q001`, `${TRACK}-q002`, `${TRACK}-q003`, `${TRACK}-q004`, `${TRACK}-q005`],
	},
};

const flashcardsFile: KruR2FlashcardsFile = {
	version: "t",
	updatedAt: "2026-12-25T00:00:00Z",
	cards: [
		{ id: "fc-b-1", subjectId: "b-teaching", front: "b1", back: "b1" },
		{ id: "fc-b-2", subjectId: "b-teaching", front: "b2", back: "b2" },
		{ id: "fc-unk-1", subjectId: "unknown-subject", front: "u1", back: "u1" },
		{ id: "fc-a-1", subjectId: "a-english", front: "a1", back: "a1" },
		{ id: "fc-a-2", subjectId: "a-analysis", front: "a2", back: "a2" },
	],
};

const manifest: KruR2Manifest = {
	version: "t",
	updatedAt: "2026-12-25T00:00:00Z",
	source: "test",
	totalQuestions: 3,
	flashcardCount: 5,
	tracks: [{ id: TRACK, key: kruTrackKey(TRACK), partId: "b", subjectId: "b-teaching", questionCount: 3 }],
	sets: [{ id: SET, partId: "b", kind: "subject", subjectId: "b-teaching", number: 99, title: "ฝึก ภาค ข", questionCount: 3, topicIds: [] }],
	lessons: [{ id: LESSON, partId: "b", subjectId: "b-teaching", order: 1, title: "บทเรียน ภาค ข", description: "ทดสอบ", topicIds: [], ready: true }],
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

async function revokePass(userId: string) {
	await env.DB.prepare(`UPDATE pass SET revoked_at = ? WHERE user_id = ?`).bind(Date.now(), userId).run();
}

function progressNs() {
	return exports.UserProgress as unknown as DurableObjectNamespace<UserProgress>;
}

beforeEach(async () => {
	await env.KRU_CONTENT_R2!.put(KRU_R2_MANIFEST_KEY, JSON.stringify(manifest));
	await env.KRU_CONTENT_R2!.put(kruTrackKey(TRACK), JSON.stringify(shard));
	await env.KRU_CONTENT_R2!.put(kruLessonKey(LESSON), JSON.stringify(lessonFile));
	await env.KRU_CONTENT_R2!.put(KRU_R2_FLASHCARDS_KEY, JSON.stringify(flashcardsFile));
	resetKruR2Cache();
});

afterEach(async () => {
	await Promise.all(KEYS.map((k) => env.KRU_CONTENT_R2!.delete(k)));
	resetKruR2Cache();
});

describe("ภาค ข for paid plans only", () => {
	it("refuses a trial learner its sets, questions, reading and flashcards, but still lists the sets", async () => {
		const { client } = await trialLearner();
		expect((await client.get(`/api/kru/sets/${SET}`)).body).toEqual({ error: "paid_only" });
		expect((await client.post(`/api/kru/sets/${SET}/start`, { timerOn: false })).body).toEqual({ error: "paid_only" });
		expect((await client.get("/api/kru/flashcards?part=b")).body).toEqual({ error: "paid_only" });
		expect((await client.get("/api/kru/flashcards?subjectId=b-teaching")).body).toEqual({ error: "paid_only" });
		expect((await client.post("/api/kru/mistakes/start", { partId: "b" })).body).toEqual({ error: "paid_only" });
		expect((await client.post("/api/kru/mistakes/start", { subjectId: "b-teaching" })).body).toEqual({ error: "paid_only" });
		expect((await client.put(`/api/kru/lessons/${LESSON}/reading`, { seen: ["s1"] })).status).toBe(403);
		expect((await client.put(`/api/kru/lessons/${LESSON}/reading`, { seen: ["s1"] })).body).toEqual({ error: "paid_only" });
		// The list still shows them (the app greys them out); ภาค ก stays open on the trial.
		expect((await client.get("/api/kru/sets?part=b")).status).toBe(200);
		expect((await client.post("/api/kru/sets/a-english-1/start", { timerOn: false })).status).toBe(201);
	});

	it("filters Part B and unknown-subject flashcards before pagination slicing", async () => {
		const { client, userId } = await trialLearner();
		const page = await client.get<KruFlashcardsResponse>("/api/kru/flashcards?limit=2&offset=0");
		expect(page.status).toBe(200);
		expect(page.body.total).toBe(2);
		expect(page.body.cards.map((c) => c.id)).toEqual(["fc-a-1", "fc-a-2"]);

		await pay(userId);
		const paidPage = await client.get<KruFlashcardsResponse>("/api/kru/flashcards?limit=2&offset=0");
		expect(paidPage.status).toBe(200);
		expect(paidPage.body.total).toBe(5);
		expect(paidPage.body.cards.map((c) => c.id)).toEqual(["fc-b-1", "fc-b-2"]);
	});

	it("excludes Part B from daily start and blocks resuming or submitting Part B attempts after pass expires", async () => {
		const { client, userId } = await trialLearner();
		const trialDaily = await client.post<KruOpenAttemptResponse>("/api/kru/daily/start", {});
		expect(trialDaily.status).toBe(201);
		expect(trialDaily.body.questions.some((q) => q.subjectId === "b-teaching")).toBe(false);

		// Open a Part B set while paid, then revoke pass while still on free trial.
		await pay(userId);
		const setStart = await client.post<KruOpenAttemptResponse>(`/api/kru/sets/${SET}/start`, { timerOn: false });
		expect(setStart.status).toBe(201);

		// Also plant an open daily attempt with a Part A partId that contains a Part B question.
		const store = storeFor(progressNs(), userId);
		const mixedDailyId = crypto.randomUUID();
		const { bangkokDay } = await import("@beeready/shared");
		const today = bangkokDay(Date.now());
		const mixedDaily = await store.startSet({
			id: mixedDailyId,
			kind: "daily",
			refId: `daily:${today}`,
			partId: "a",
			questionIds: [shard.questions[0]!.id],
			questions: [shard.questions[0]!],
			info: { id: `daily:${today}`, partId: "a", kind: "subject", number: 1, title: "แผนฝึกประจำวัน", questionCount: 1, topicIds: [shard.questions[0]!.topicId] },
			limitSec: null,
			now: Date.now(),
			discardId: trialDaily.body.attemptId,
		});
		expect(mixedDaily.attempt.id).toBe(mixedDailyId);

		await revokePass(userId);

		// Submit unfinished Part B attempt -> 403 paid_only.
		const submitB = await client.post(`/api/kru/attempts/${setStart.body.attemptId}/submit`, {
			answers: shard.questions.map((q) => ({ questionId: q.id, choice: 0 })),
			epoch: setStart.body.pageEpoch,
			base: { epoch: setStart.body.savedEpoch, seq: setStart.body.savedSeq },
		});
		expect(submitB.status).toBe(403);
		expect(submitB.body).toEqual({ error: "paid_only" });

		// Resume or submit mixed daily attempt containing Part B question -> 403 paid_only.
		const resumeDaily = await client.post("/api/kru/daily/start", {});
		expect(resumeDaily.status).toBe(403);
		expect(resumeDaily.body).toEqual({ error: "paid_only" });

		const submitMixed = await client.post(`/api/kru/attempts/${mixedDailyId}/submit`, {
			answers: [{ questionId: shard.questions[0]!.id, choice: 0 }],
		});
		expect(submitMixed.status).toBe(403);
		expect(submitMixed.body).toEqual({ error: "paid_only" });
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
