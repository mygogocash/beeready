import {
  KRU_R2_FLASHCARDS_KEY,
  KRU_R2_MANIFEST_KEY,
  type KruCatalogResponse,
  type KruFlashcardsResponse,
  type KruLessonResponse,
  type KruLessonsResponse,
  type KruMeResponse,
  type KruMistakesResponse,
  type KruOpenAttemptResponse,
  type KruPrintResponse,
  type KruQuizResponse,
  type KruR2FlashcardsFile,
  type KruR2LessonFile,
  type KruR2Manifest,
  type KruR2TrackShard,
  type KruResultResponse,
  type Question,
  kruFlashcardsKey,
  kruLessonKey,
  kruReleasePrefix,
  kruTrackKey,
} from "@beeready/shared";
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { loadKruR2Manifest, loadKruR2Track, resetKruR2Cache } from "../src/kru/content-r2";
import { kruObjectName, type UserProgress } from "../src/progress-do";
import { Client, signInGuest } from "./helpers";

const ns = exports.UserProgress as unknown as DurableObjectNamespace<UserProgress>;

let seq = 0;
const BASIC_PROFILE = {
  nickname: "มายด์",
  fullName: "",
  birthday: null,
  avatar: { id: "bee", color: "#F6B23E" },
  notebook: { goal: "", why: "", affirmation: "" },
};

const TEST_TRACK_ID = "b-major-06";
const TEST_TRACK_KEY = kruTrackKey(TEST_TRACK_ID);
const TEST_SET_ID = "b-major-06-1";

const SAMPLE_SHARD: KruR2TrackShard = {
  version: "2026.12.1",
  trackId: TEST_TRACK_ID,
  partId: "b",
  subjectId: "b-major",
  majorId: "major-06",
  questions: [
    {
      id: "r2-m06-01",
      subjectId: "b-major",
      topicId: "b-major-06",
      prompt: "โปรโตคอลใดทำงานที่ Layer 4 และรับประกันการส่งข้อมูลตามลำดับ?",
      choices: ["UDP", "TCP", "ICMP", "ARP"],
      answerIndex: 1,
      explanation: "TCP ให้บริการแบบ connection-oriented และรับประกันลำดับแพ็กเก็ต",
      refRule: "OSI Model / RFC 9293 (Transmission Control Protocol)",
      trapNote: "ระวังสับสนกับ UDP ซึ่งเร็วกว่าแต่ไม่รับประกันลำดับ",
      difficulty: 2,
    },
    {
      id: "r2-m06-02",
      subjectId: "b-major",
      topicId: "b-major-06",
      prompt: "โครงสร้างข้อมูลใดทำงานตามหลัก LIFO?",
      choices: ["Queue", "Stack", "Heap", "Graph"],
      answerIndex: 1,
      explanation: "Stack นำข้อมูลที่เข้าหลังสุดออกมาก่อน (Last-In, First-Out)",
      refRule: "CS101 Data Structures",
      trapNote: "Queue ใช้หลัก FIFO ไม่ใช่ LIFO",
      difficulty: 1,
    },
    {
      id: "r2-m06-03",
      subjectId: "b-major",
      topicId: "b-major-06",
      prompt: "คำสั่ง SQL ใดใช้ลบตารางพร้อมโครงสร้างทั้งหมด?",
      choices: ["DELETE TABLE", "DROP TABLE", "TRUNCATE TABLE", "REMOVE TABLE"],
      answerIndex: 1,
      explanation: "DROP TABLE ลบทั้งข้อมูลและโครงสร้างตารางออกจากฐานข้อมูล",
      refRule: "ANSI SQL DDL",
      trapNote: "TRUNCATE ลบเฉพาะแถวข้อมูล แต่ยังคงโครงสร้างตารางไว้",
      difficulty: 3,
    },
  ],
};

const SAMPLE_MANIFEST: KruR2Manifest = {
  version: "2026.12.1",
  updatedAt: "2026-12-19T09:00:00Z",
  source: "test-seed",
  totalQuestions: 33,
  flashcardCount: 3,
  tracks: [
    {
      id: TEST_TRACK_ID,
      key: TEST_TRACK_KEY,
      partId: "b",
      subjectId: "b-major",
      majorId: "major-06",
      title: "คอมพิวเตอร์",
      questionCount: SAMPLE_SHARD.questions.length,
      topicIds: ["b-major-06"],
    },
  ],
  sets: [
    {
      id: TEST_SET_ID,
      partId: "b",
      kind: "subject",
      subjectId: "b-major",
      majorId: "major-06",
      number: 1,
      title: "ฝึกวิชาเอกคอมพิวเตอร์ ชุดที่ 1",
      questionCount: SAMPLE_SHARD.questions.length,
      topicIds: ["b-major-06"],
    },
  ],
};

const SAMPLE_FLASHCARDS: KruR2FlashcardsFile = {
  version: "2026.12.1",
  updatedAt: "2026-12-19T09:00:00Z",
  source: "test-seed",
  cards: [
    {
      id: "fc-m06-1",
      subjectId: "b-major",
      topicId: "b-major-06",
      majorId: "major-06",
      front: "TCP vs UDP ต่างกันอย่างไร?",
      back: "TCP reliable & ordered, UDP connectionless & faster",
      refRule: "RFC 9293 / RFC 768",
      difficulty: 2,
      tags: ["network"],
    },
    {
      id: "fc-m06-2",
      subjectId: "b-major",
      topicId: "b-major-06",
      majorId: "major-06",
      front: "LIFO คือโครงสร้างข้อมูลใด?",
      back: "Stack",
      difficulty: 1,
      tags: ["ds"],
    },
    {
      id: "fc-a-law-1",
      subjectId: "a-teacher",
      topicId: "a-teacher-law",
      front: "พ.ร.บ.การศึกษาแห่งชาติ บังคับใช้ปีใด?",
      back: "พ.ศ. 2542",
      difficulty: 2,
      tags: ["law"],
    },
  ],
};

const R2_KEYS = [KRU_R2_MANIFEST_KEY, TEST_TRACK_KEY, KRU_R2_FLASHCARDS_KEY];

async function clearR2() {
  const bucket = env.KRU_CONTENT_R2;
  if (!bucket) return;
  await Promise.all(R2_KEYS.map((k) => bucket.delete(k)));
}

async function seedR2() {
  const bucket = env.KRU_CONTENT_R2;
  expect(bucket, "KRU_CONTENT_R2 binding must be configured in test mode").toBeDefined();
  await bucket!.put(KRU_R2_MANIFEST_KEY, JSON.stringify(SAMPLE_MANIFEST));
  await bucket!.put(TEST_TRACK_KEY, JSON.stringify(SAMPLE_SHARD));
  await bucket!.put(KRU_R2_FLASHCARDS_KEY, JSON.stringify(SAMPLE_FLASHCARDS));
  resetKruR2Cache();
}

async function signUp({ profile = true } = {}): Promise<{ client: Client; userId: string }> {
  const client = new Client();
  const res = await client.post("/api/auth/sign-up/email", {
    name: "มายด์",
    email: `kru-r2-${Date.now()}-${seq++}@example.com`,
    password: "correct horse 8",
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const userId = res.body.user.id as string;
  if (profile) {
    const p = await client.put("/api/kru/profile", { ...BASIC_PROFILE, expectUserId: userId });
    expect(p.status, JSON.stringify(p.body)).toBe(200);
  }
  return { client, userId };
}

/** ภาค ข is for paid plans only: tests that open ภาค ข content give the learner a pass first. */
async function grantPass(userId: string) {
  const now = Date.now();
  await env.DB.prepare(
    "INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at, revoked_at) VALUES (?, ?, 'month', 45, ?, ?, ?, NULL)",
  )
    .bind(`test-partb-${userId}`, userId, now - 1000, now - 1000, now + 86_400_000)
    .run();
}

async function joinedDaysAgo(userId: string, days: number) {
  await runInDurableObject(ns.getByName(kruObjectName(userId)), async (_o, state) => {
    state.storage.sql.exec(`UPDATE kru_meta SET value = ? WHERE key = 'enrolled_at'`, String(Date.now() - days * 86_400_000));
  });
}

function assertNoAnswerFields(payload: unknown) {
  const text = JSON.stringify(payload);
  expect(text).not.toContain('"answerIndex"');
  expect(text).not.toContain('"explanation"');
  expect(text).not.toContain('"refRule"');
  expect(text).not.toContain('"trapNote"');
}

describe("kru R2 content backend", () => {
  beforeEach(async () => {
    await clearR2();
    resetKruR2Cache();
  });

  afterEach(async () => {
    await clearR2();
    resetKruR2Cache();
  });

  it("binds a real workerd R2 bucket in test mode", async () => {
    expect(env.KRU_CONTENT_R2).toBeDefined();
    await env.KRU_CONTENT_R2!.put("kru/live/_smoke.txt", "ok");
    const obj = await env.KRU_CONTENT_R2!.get("kru/live/_smoke.txt");
    expect(await obj?.text()).toBe("ok");
    await env.KRU_CONTENT_R2!.delete("kru/live/_smoke.txt");
  });

  it("falls back to bundled catalog when R2 is empty", async () => {
    const { client } = await signUp();
    const res = await client.get<KruCatalogResponse>("/api/kru/catalog");
    expect(res.status).toBe(200);
    expect(res.body.source).toBe("bundled");
    expect(res.body.catalog.sets).toHaveLength(4);
    expect(res.body.catalog.sets.map((s) => s.id).sort()).toEqual([
      "a-analysis-1",
      "a-english-1",
      "a-full-1",
      "a-teacher-1",
    ]);

    const fc = await client.get<KruFlashcardsResponse>("/api/kru/flashcards");
    expect(fc.status).toBe(200);
    expect(fc.body).toEqual({ source: "bundled", total: 0, cards: [] });
  });

  it("enforces auth and trial gating on new endpoints", async () => {
    await seedR2();
    const anon = new Client();
    expect((await anon.get("/api/kru/catalog")).status).toBe(401);
    expect((await anon.get("/api/kru/sets")).status).toBe(401);
    expect((await anon.get(`/api/kru/sets/${TEST_SET_ID}`)).status).toBe(401);
    expect((await anon.get("/api/kru/flashcards")).status).toBe(401);

    const guest = await signInGuest();
    expect((await guest.get("/api/kru/catalog")).body).toEqual({ error: "account_required" });

    const { client, userId } = await signUp();
    await joinedDaysAgo(userId, 45);
    expect((await client.get("/api/kru/catalog")).status).toBe(200);
    expect((await client.get(`/api/kru/sets/${TEST_SET_ID}`)).body).toEqual({ error: "trial_ended" });
    expect((await client.get("/api/kru/flashcards")).body).toEqual({ error: "trial_ended" });
  });

  it("serves merged R2 catalog, stripped public questions, and review refRule/trapNote", async () => {
    await seedR2();
    const { client, userId } = await signUp();
    await grantPass(userId);

    const cat = await client.get<KruCatalogResponse>("/api/kru/catalog");
    expect(cat.status).toBe(200);
    expect(cat.body.source).toBe("r2");
    expect(cat.body.version).toBe("2026.12.1");
    expect(cat.body.totalQuestions).toBe(33);
    expect(cat.body.flashcardCount).toBe(3);
    expect(cat.body.catalog.sets).toHaveLength(5);
    expect(cat.body.catalog.sets.some((s) => s.id === TEST_SET_ID)).toBe(true);
    expect(cat.body.catalog.parts.find((p) => p.id === "b")?.contentReady).toBe(true);

    const filteredSets = await client.get<{ sets: { id: string }[]; source: string }>(
      "/api/kru/sets?part=b&majorId=major-06",
    );
    expect(filteredSets.status).toBe(200);
    expect(filteredSets.body.source).toBe("r2");
    expect(filteredSets.body.sets.map((s) => s.id)).toEqual([TEST_SET_ID]);

    // GET /api/kru/sets/:id keeps difficulty and strips all answer-key fields.
    const setRes = await client.get<{ set: { id: string }; questions: Question[]; source: string }>(
      `/api/kru/sets/${TEST_SET_ID}`,
    );
    expect(setRes.status).toBe(200);
    expect(setRes.body.source).toBe("r2");
    expect(setRes.body.questions).toHaveLength(3);
    expect(setRes.body.questions[0]?.difficulty).toBe(2);
    assertNoAnswerFields(setRes.body);

    // Start attempt on R2 set -> questions stripped.
    const start = await client.post<KruOpenAttemptResponse>(`/api/kru/sets/${TEST_SET_ID}/start`, { timerOn: false });
    expect(start.status).toBe(201);
    expect(start.body.questions).toHaveLength(3);
    expect(start.body.questions[1]?.difficulty).toBe(1);
    assertNoAnswerFields(start.body);

    // Submit with 1 wrong answer (r2-m06-02) and 2 correct answers.
    const submit = await client.post<KruResultResponse>(`/api/kru/attempts/${start.body.attemptId}/submit`, {
      answers: [
        { questionId: "r2-m06-01", choice: 1 },
        { questionId: "r2-m06-02", choice: 0 }, // wrong (correct is 1)
        { questionId: "r2-m06-03", choice: 1 },
      ],
      epoch: start.body.pageEpoch,
      base: { epoch: start.body.savedEpoch, seq: start.body.savedSeq },
    });
    expect(submit.status).toBe(200);
    expect(submit.body.attempt.correct).toBe(2);
    assertNoAnswerFields(submit.body.questions);

    const rev1 = submit.body.review.find((r) => r.questionId === "r2-m06-01")!;
    expect(rev1.correct).toBe(true);
    expect(rev1.refRule).toBe("OSI Model / RFC 9293 (Transmission Control Protocol)");
    expect(rev1.trapNote).toBe("ระวังสับสนกับ UDP ซึ่งเร็วกว่าแต่ไม่รับประกันลำดับ");

    // Wrong answer lands in GET /api/kru/mistakes with its R2 prompt and can be resolved.
    const mistakes = await client.get<KruMistakesResponse & { items: { prompt?: string }[] }>("/api/kru/mistakes");
    expect(mistakes.status).toBe(200);
    expect(mistakes.body.total).toBe(1);
    expect(mistakes.body.items[0]?.questionId).toBe("r2-m06-02");
    expect(mistakes.body.items[0]?.prompt).toBe("โครงสร้างข้อมูลใดทำงานตามหลัก LIFO?");

    const retryStart = await client.post<KruOpenAttemptResponse>("/api/kru/mistakes/start", { partId: "b" });
    expect(retryStart.status).toBe(201);
    expect(retryStart.body.questions.map((q) => q.id)).toEqual(["r2-m06-02"]);
    assertNoAnswerFields(retryStart.body);

    const retrySubmit = await client.post<KruResultResponse>(`/api/kru/attempts/${retryStart.body.attemptId}/submit`, {
      answers: [{ questionId: "r2-m06-02", choice: 1 }],
      epoch: retryStart.body.pageEpoch,
      base: { epoch: retryStart.body.savedEpoch, seq: retryStart.body.savedSeq },
    });
    expect(retrySubmit.status).toBe(200);
    expect(retrySubmit.body.attempt.correct).toBe(1);

    const afterMistakes = await client.get<KruMistakesResponse>("/api/kru/mistakes");
    expect(afterMistakes.status).toBe(200);
    expect(afterMistakes.body.total).toBe(0);
  });

  it("serves a set from its own track: whole track for the full set, one subject for a cut set", async () => {
    const q = (n: number, subjectId: string) => ({
      id: `a-v3-s02-q${String(n).padStart(3, "0")}`,
      subjectId,
      topicId: `${subjectId}-t`,
      prompt: `ข้อ ${n}`,
      choices: ["1", "2", "3", "4"],
      answerIndex: n % 4,
      explanation: `เฉลย ${n}`,
    });
    const own: KruR2TrackShard = {
      version: "v3",
      trackId: "a-v3-s02",
      partId: "a",
      subjectId: "a-full",
      questions: [q(1, "a-analysis"), q(2, "a-analysis"), q(3, "a-english"), q(4, "a-teacher")],
    };
    const decoy: KruR2TrackShard = { ...SAMPLE_SHARD, trackId: "a-old", partId: "a", subjectId: "a-analysis", majorId: undefined };
    const manifest: KruR2Manifest = {
      ...SAMPLE_MANIFEST,
      tracks: [
        { id: "a-v3-s02", key: kruTrackKey("a-v3-s02"), partId: "a", subjectId: "a-full", questionCount: 4 },
        { id: "a-old", key: kruTrackKey("a-old"), partId: "a", subjectId: "a-analysis", questionCount: 3, retired: true },
      ],
      sets: [
        { id: "a-full-2", partId: "a", kind: "full", number: 2, title: "สอบชุดเต็ม ภาค ก. ชุดที่ 2", questionCount: 4, topicIds: [] },
        { id: "a-analysis-2", partId: "a", kind: "subject", subjectId: "a-analysis", number: 2, title: "คิดวิเคราะห์ ชุดที่ 2", questionCount: 2, topicIds: [] },
      ],
      setTracks: { "a-full-2": "a-v3-s02", "a-analysis-2": "a-v3-s02" },
    };
    const bucket = env.KRU_CONTENT_R2!;
    await bucket.put(KRU_R2_MANIFEST_KEY, JSON.stringify(manifest));
    await bucket.put(kruTrackKey("a-v3-s02"), JSON.stringify(own));
    await bucket.put(kruTrackKey("a-old"), JSON.stringify(decoy));
    resetKruR2Cache();
    try {
      const { client } = await signUp();
      const full = await client.get<{ questions: Question[] }>("/api/kru/sets/a-full-2");
      expect(full.status).toBe(200);
      expect(full.body.questions.map((x) => x.id)).toEqual(own.questions.map((x) => x.id));
      const cut = await client.get<{ set: { questionCount: number }; questions: Question[] }>("/api/kru/sets/a-analysis-2");
      expect(cut.body.questions.map((x) => x.id)).toEqual(["a-v3-s02-q001", "a-v3-s02-q002"]);
      expect(cut.body.set.questionCount).toBe(2);
      assertNoAnswerFields(cut.body);

      // A cold isolate still grades by id: the id prefix leads to the set's track.
      const start = await client.post<KruOpenAttemptResponse>("/api/kru/sets/a-analysis-2/start", { timerOn: false });
      expect(start.status).toBe(201);
      resetKruR2Cache();
      const submit = await client.post<KruResultResponse>(`/api/kru/attempts/${start.body.attemptId}/submit`, {
        answers: [
          { questionId: "a-v3-s02-q001", choice: 1 },
          { questionId: "a-v3-s02-q002", choice: 0 },
        ],
        epoch: start.body.pageEpoch,
        base: { epoch: start.body.savedEpoch, seq: start.body.savedSeq },
      });
      expect(submit.status).toBe(200);
      expect(submit.body.attempt.correct).toBe(1);
    } finally {
      await Promise.all([kruTrackKey("a-v3-s02"), kruTrackKey("a-old")].map((k) => bucket.delete(k)));
    }
  });

  it("serves a lesson set and a 60-question subject set whole from their own tracks", async () => {
    const q = (track: string, n: number, subjectId: string) => ({
      id: `${track}-q${String(n).padStart(3, "0")}`,
      subjectId,
      topicId: `${subjectId}-series`,
      prompt: `ข้อ ${n}`,
      choices: ["1", "2", "3", "4"],
      answerIndex: n % 4,
      explanation: `เฉลย ${n}`,
    });
    const les: KruR2TrackShard = { version: "v3b", trackId: "a-v3-an-series-001", partId: "a", subjectId: "a-analysis", questions: [1, 2, 3].map((n) => q("a-v3-an-series-001", n, "a-analysis")) };
    const sub: KruR2TrackShard = { version: "v3b", trackId: "a-v3-analysis-002", partId: "a", subjectId: "a-analysis", questions: [1, 2].map((n) => q("a-v3-analysis-002", n, "a-analysis")) };
    const manifest: KruR2Manifest = {
      ...SAMPLE_MANIFEST,
      tracks: [
        { id: les.trackId, key: kruTrackKey(les.trackId), partId: "a", subjectId: "a-analysis", questionCount: 3 },
        { id: sub.trackId, key: kruTrackKey(sub.trackId), partId: "a", subjectId: "a-analysis", questionCount: 2 },
      ],
      sets: [
        { id: "a-an-series-set-1", partId: "a", kind: "lesson", subjectId: "a-analysis", lessonId: "a-an-series", number: 1, title: "ฝึกบท อนุกรม ชุดที่ 1", questionCount: 3, topicIds: ["a-analysis-series"] },
        { id: "a-analysis-60-2", partId: "a", kind: "subject", subjectId: "a-analysis", number: 2, title: "ฝึกคิดวิเคราะห์ ชุดที่ 2", questionCount: 2, topicIds: [] },
      ],
      setTracks: { "a-an-series-set-1": les.trackId, "a-analysis-60-2": sub.trackId },
    };
    const bucket = env.KRU_CONTENT_R2!;
    await bucket.put(KRU_R2_MANIFEST_KEY, JSON.stringify(manifest));
    await bucket.put(kruTrackKey(les.trackId), JSON.stringify(les));
    await bucket.put(kruTrackKey(sub.trackId), JSON.stringify(sub));
    resetKruR2Cache();
    try {
      const { client } = await signUp();
      const lesson = await client.get<{ set: { kind: string; lessonId?: string }; questions: Question[] }>("/api/kru/sets/a-an-series-set-1");
      expect(lesson.status).toBe(200);
      expect(lesson.body.set.kind).toBe("lesson");
      expect(lesson.body.set.lessonId).toBe("a-an-series");
      expect(lesson.body.questions.map((x) => x.id)).toEqual(les.questions.map((x) => x.id));
      assertNoAnswerFields(lesson.body);
      const subject = await client.get<{ questions: Question[] }>("/api/kru/sets/a-analysis-60-2");
      expect(subject.body.questions.map((x) => x.id)).toEqual(sub.questions.map((x) => x.id));
    } finally {
      await Promise.all([les.trackId, sub.trackId].map((k) => bucket.delete(kruTrackKey(k))));
    }
  });

  it("filters flashcards by part, majorId, categoryId, limit and offset", async () => {
    await seedR2();
    const { client, userId } = await signUp();
    await grantPass(userId);

    const all = await client.get<KruFlashcardsResponse>("/api/kru/flashcards");
    expect(all.status).toBe(200);
    expect(all.body.source).toBe("r2");
    expect(all.body.total).toBe(3);
    expect(all.body.cards).toHaveLength(3);

    const major = await client.get<KruFlashcardsResponse>("/api/kru/flashcards?majorId=major-06&limit=1&offset=1");
    expect(major.status).toBe(200);
    expect(major.body.total).toBe(2);
    expect(major.body.cards).toHaveLength(1);
    expect(major.body.cards[0]?.id).toBe("fc-m06-2");

    const byTag = await client.get<KruFlashcardsResponse>("/api/kru/flashcards?part=b&categoryId=network");
    expect(byTag.status).toBe(200);
    expect(byTag.body.total).toBe(1);
    expect(byTag.body.cards[0]?.id).toBe("fc-m06-1");

    const partA = await client.get<KruFlashcardsResponse>("/api/kru/flashcards?part=a");
    expect(partA.status).toBe(200);
    expect(partA.body.total).toBe(1);
    expect(partA.body.cards[0]?.id).toBe("fc-a-law-1");
  });

  it("persists, updates, clears and validates majorId on PUT /api/kru/profile", async () => {
    const { client, userId } = await signUp();

    // Valid partial update.
    const setRes = await client.put("/api/kru/profile", {
      expectUserId: userId,
      partial: true,
      majorId: "major-06",
    });
    expect(setRes.status).toBe(200);
    expect(setRes.body.profile.majorId).toBe("major-06");

    const me1 = await client.get<KruMeResponse>("/api/kru/me");
    expect(me1.status).toBe(200);
    expect(me1.body.profile?.majorId).toBe("major-06");

    // Reject invalid majorId.
    const bad = await client.put("/api/kru/profile", {
      expectUserId: userId,
      partial: true,
      majorId: "major-99",
    });
    expect(bad.status).toBe(400);
    expect(bad.body.fields.majorId).toBeTruthy();

    // Accept null to clear majorId.
    const cleared = await client.put("/api/kru/profile", {
      expectUserId: userId,
      partial: true,
      majorId: null,
    });
    expect(cleared.status).toBe(200);
    expect(cleared.body.profile.majorId).toBeNull();
  });

  it("falls back safely to bundled catalog when manifest in R2 is corrupt or invalid", async () => {
    const { client } = await signUp();

    await env.KRU_CONTENT_R2!.put(KRU_R2_MANIFEST_KEY, "{not valid json");
    resetKruR2Cache();
    const corrupt = await client.get<KruCatalogResponse>("/api/kru/catalog");
    expect(corrupt.status).toBe(200);
    expect(corrupt.body.source).toBe("bundled");
    expect(corrupt.body.catalog.sets).toHaveLength(4);

    await env.KRU_CONTENT_R2!.put(
      KRU_R2_MANIFEST_KEY,
      JSON.stringify({ version: "bad", totalQuestions: -1, tracks: "nope", sets: [] }),
    );
    resetKruR2Cache();
    const invalid = await client.get<KruCatalogResponse>("/api/kru/catalog");
    expect(invalid.status).toBe(200);
    expect(invalid.body.source).toBe("bundled");
    expect(invalid.body.catalog.sets).toHaveLength(4);
  });

  it("serves R2 structured lessons, strips quiz answer keys, scores quizzes, saves reading, prints, and handles corrupt lessons", async () => {
    const lessonId = "b-major-06-prestudy";
    const otherMajorLessonId = "b-major-01-prestudy";
    const shard: KruR2TrackShard = {
      ...SAMPLE_SHARD,
      questions: [
        ...SAMPLE_SHARD.questions,
        {
          id: "r2-m06-04",
          subjectId: "b-major",
          topicId: "b-major-06",
          prompt: "HTTP status code 404 หมายถึงอะไร?",
          choices: ["OK", "Not Found", "Forbidden", "Server Error"],
          answerIndex: 1,
          explanation: "404 Not Found คือไม่พบทรัพยากรที่ร้องขอ",
          refRule: "RFC 9110",
          trapNote: "403 คือ Forbidden ไม่ใช่ Not Found",
          difficulty: 1,
        },
        {
          id: "r2-m06-05",
          subjectId: "b-major",
          topicId: "b-major-06",
          prompt: "อัลกอริทึมใดใช้หาเส้นทางที่สั้นที่สุดแบบน้ำหนักไม่ติดลบ?",
          choices: ["DFS", "Dijkstra", "Bubble Sort", "Hashing"],
          answerIndex: 1,
          explanation: "Dijkstra ใช้หา shortest path เมื่อน้ำหนักเป็นค่าไม่ติดลบ",
          refRule: "Graph Algorithms",
          trapNote: "หากมีน้ำหนักติดลบต้องใช้ Bellman-Ford",
          difficulty: 3,
        },
      ],
    };
    const otherShard: KruR2TrackShard = {
      version: "2026.12.2",
      trackId: "b-major-01",
      partId: "b",
      subjectId: "b-major",
      majorId: "major-01",
      questions: Array.from({ length: 5 }, (_, i) => ({
        id: `r2-m01-0${i + 1}`,
        subjectId: "b-major",
        topicId: "b-major-01",
        prompt: `คำถามภาษาไทยข้อ ${i + 1}`,
        choices: ["ก", "ข", "ค", "ง"],
        answerIndex: 0,
        explanation: "เฉลย",
      })),
    };
    const lessonFile: KruR2LessonFile = {
      version: "2026.12.2",
      lessonId,
      updatedAt: "2026-12-19T12:00:00Z",
      doc: {
        id: lessonId,
        version: 1,
        title: "PreStudy คอมพิวเตอร์",
        subtitle: "สรุปเครือข่ายและโครงสร้างข้อมูล",
        kicker: "ปูพื้นฐาน · วิชาเอกคอมพิวเตอร์",
        sections: [
          {
            id: "sec-1",
            title: "โครงสร้างข้อมูล",
            blocks: [
              { type: "paragraph", text: "เรียนรู้ **Stack** และ **Queue**" },
              { type: "trap", text: "จุดระวัง: อย่าสลับ LIFO กับ FIFO" },
            ],
          },
        ],
        quiz: shard.questions.map((q) => q.id),
        practiceSetId: TEST_SET_ID,
      },
    };
    const otherLessonFile: KruR2LessonFile = {
      version: "2026.12.2",
      lessonId: otherMajorLessonId,
      updatedAt: "2026-12-19T12:00:00Z",
      doc: {
        id: otherMajorLessonId,
        version: 1,
        title: "PreStudy ภาษาไทย",
        subtitle: "สรุปหลักภาษาไทย",
        sections: [{ id: "sec-1", title: "เสียง", blocks: [{ type: "paragraph", text: "ไตรยางศ์" }] }],
        quiz: otherShard.questions.map((q) => q.id),
      },
    };
    const manifest: KruR2Manifest = {
      ...SAMPLE_MANIFEST,
      version: "2026.12.2",
      totalQuestions: 10,
      lessonCount: 2,
      tracks: [
        { ...SAMPLE_MANIFEST.tracks[0]!, questionCount: 5 },
        {
          id: "b-major-01",
          key: kruTrackKey("b-major-01"),
          partId: "b",
          subjectId: "b-major",
          majorId: "major-01",
          title: "ภาษาไทย",
          questionCount: 5,
          topicIds: ["b-major-01"],
        },
      ],
      lessons: [
        {
          id: lessonId,
          partId: "b",
          subjectId: "b-major",
          majorId: "major-06",
          tier: "prestudy",
          order: 36,
          title: "PreStudy คอมพิวเตอร์",
          description: "สรุปเครือข่ายและโครงสร้างข้อมูล",
          topicIds: ["b-major-06"],
          ready: true,
        },
        {
          id: otherMajorLessonId,
          partId: "b",
          subjectId: "b-major",
          majorId: "major-01",
          tier: "prestudy",
          order: 31,
          title: "PreStudy ภาษาไทย",
          description: "สรุปหลักภาษาไทย",
          topicIds: ["b-major-01"],
          ready: true,
        },
      ],
    };

    await env.KRU_CONTENT_R2!.put(TEST_TRACK_KEY, JSON.stringify(shard));
    await env.KRU_CONTENT_R2!.put(kruTrackKey("b-major-01"), JSON.stringify(otherShard));
    await env.KRU_CONTENT_R2!.put(kruLessonKey(lessonId), JSON.stringify(lessonFile));
    await env.KRU_CONTENT_R2!.put(kruLessonKey(otherMajorLessonId), JSON.stringify(otherLessonFile));
    await env.KRU_CONTENT_R2!.put(KRU_R2_MANIFEST_KEY, JSON.stringify(manifest));
    await env.KRU_CONTENT_R2!.put(KRU_R2_FLASHCARDS_KEY, JSON.stringify(SAMPLE_FLASHCARDS));
    resetKruR2Cache();

    const { client, userId } = await signUp();
    await grantPass(userId);
    await client.put("/api/kru/profile", { expectUserId: userId, partial: true, majorId: "major-06" });

    // Catalog merges R2 lessons and exposes lessonCount.
    const cat = await client.get<KruCatalogResponse>("/api/kru/catalog");
    expect(cat.status).toBe(200);
    expect(cat.body.lessonCount).toBe(2);
    expect(cat.body.catalog.lessons.some((l) => l.id === lessonId)).toBe(true);
    expect(cat.body.catalog.parts.find((p) => p.id === "b")?.contentReady).toBe(true);

    // GET /lessons/:id returns lesson + 5 public quiz questions (zero answer keys).
    const lessonRes = await client.get<KruLessonResponse>(`/api/kru/lessons/${lessonId}`);
    expect(lessonRes.status).toBe(200);
    expect(lessonRes.body.doc.title).toBe("PreStudy คอมพิวเตอร์");
    expect(lessonRes.body.quiz).toHaveLength(5);
    assertNoAnswerFields(lessonRes.body.quiz);

    // PUT /lessons/:id/reading persists section ids for R2 lessons.
    const readRes = await client.put<{ seen: string[] }>(`/api/kru/lessons/${lessonId}/reading`, {
      seen: ["sec-1"],
      expectUserId: userId,
    });
    expect(readRes.status).toBe(200);
    expect(readRes.body.seen).toContain("sec-1");

    // Stale quizRev is rejected.
    const stale = await client.post(`/api/kru/lessons/${lessonId}/quiz`, {
      answers: shard.questions.map((q) => ({ questionId: q.id, choice: 1 })),
      quizRev: "00000000",
    });
    expect(stale.status).toBe(409);

    // Valid quiz submission scores R2 questions and exposes refRule/trapNote in review.
    const quizRes = await client.post<KruQuizResponse>(`/api/kru/lessons/${lessonId}/quiz`, {
      answers: shard.questions.map((q) => ({ questionId: q.id, choice: 1 })),
      quizRev: lessonRes.body.quizRev,
      submissionId: crypto.randomUUID(),
    });
    expect(quizRes.status).toBe(200);
    expect(quizRes.body.correct).toBe(5);
    expect(quizRes.body.pct).toBe(100);
    expect(quizRes.body.review[0]?.refRule).toBe("OSI Model / RFC 9293 (Transmission Control Protocol)");
    expect(quizRes.body.review[0]?.trapNote).toContain("UDP");

    // GET /lessons includes updated understanding for R2 lesson.
    const listRes = await client.get<KruLessonsResponse>("/api/kru/lessons");
    expect(listRes.status).toBe(200);
    expect(listRes.body.understanding[lessonId]).toBe(100);

    // Calendar accepts R2 lesson id for study mark.
    const calRes = await client.post("/api/kru/calendar", {
      day: "2026-12-20",
      type: "study",
      lessonId,
      repeat: "none",
      clientId: crypto.randomUUID(),
    });
    expect(calRes.status).toBe(201);

    // Trial: a ภาค ข lesson (and its PDF export) is paid only.
    const trial = await signUp();
    expect((await trial.client.get(`/api/kru/lessons/${lessonId}`)).body).toEqual({ error: "paid_only" });
    expect((await trial.client.get(`/api/kru/lessons/${lessonId}/print`)).status).toBe(403);

    // Grant paid pass and verify /print/all?part=b filters to learner's majorId (major-06, not major-01).
    const now = Date.now();
    await env.DB.prepare(
      "INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at, revoked_at) VALUES (?, ?, 'month', 45, ?, ?, ?, NULL)",
    )
      .bind(`test-paid-${userId}`, userId, now - 1000, now - 1000, now + 86_400_000)
      .run()
      .catch(() => undefined);
    // Paid: single lesson print returns R2 lesson + answers.
    const printOne = await client.get<KruPrintResponse>(`/api/kru/lessons/${lessonId}/print`);
    expect(printOne.status).toBe(200);
    expect(printOne.body.lessons).toHaveLength(1);
    expect(printOne.body.lessons[0]?.questions).toHaveLength(5);
    const printB = await client.get<KruPrintResponse>("/api/kru/print/all?part=b");
    expect(printB.status).toBe(200);
    expect(printB.body.lessons.map((l) => l.doc.id)).toEqual([lessonId]);

    // Corrupt lesson JSON fails safely with 404 (never 500).
    await env.KRU_CONTENT_R2!.put(kruLessonKey(lessonId), "{broken json");
    resetKruR2Cache();
    const broken = await client.get(`/api/kru/lessons/${lessonId}`);
    expect(broken.status).toBe(404);
  });

  it("rejects invalid track.id without throwing, caches resolved manifest safely across concurrent requests, and skips cache on cache:false", async () => {
    resetKruR2Cache();
    // Non-slug track ids return null instead of throwing from kruTrackKey.
    expect(await loadKruR2Track(env as never, "../evil")).toBeNull();
    expect(await loadKruR2Track(env as never, "BAD_TRACK")).toBeNull();
    expect(
      await loadKruR2Track(env as never, "valid-id", {
        id: "../evil",
        key: "kru/tracks/../evil.json",
        partId: "b",
        subjectId: "b-major-06",
        questionCount: 1,
      }),
    ).toBeNull();

    // Sequential manifest loads reuse the resolved manifest cache (one R2 get call).
    await env.KRU_CONTENT_R2!.put(KRU_R2_MANIFEST_KEY, JSON.stringify(SAMPLE_MANIFEST));
    let gets = 0;
    const origGet = env.KRU_CONTENT_R2!.get.bind(env.KRU_CONTENT_R2);
    const wrappedBucket = new Proxy(env.KRU_CONTENT_R2!, {
      get(target, prop, receiver) {
        if (prop === "get") {
          return async (key: string) => {
            gets++;
            return origGet(key);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const fakeEnv = { ...env, KRU_CONTENT_R2: wrappedBucket } as never;
    const m1 = await loadKruR2Manifest(fakeEnv);
    const m2 = await loadKruR2Manifest(fakeEnv);
    expect(m1).toBeTruthy();
    expect(m2).toEqual(m1);
    expect(gets).toBe(1);

    // Concurrent HTTP requests on an empty R2 cache must each use their own I/O context (never 500).
    resetKruR2Cache();
    const { client } = await signUp();
    const responses = await Promise.all([
      client.get("/api/kru/catalog"),
      client.get("/api/kru/catalog"),
      client.get("/api/kru/catalog"),
      client.get("/api/kru/catalog"),
    ]);
    for (const res of responses) {
      expect(res.status).toBe(200);
    }

    // cache: false loads the shard without populating trackCache (a second call hits R2 again).
    await env.KRU_CONTENT_R2!.put(TEST_TRACK_KEY, JSON.stringify(SAMPLE_SHARD));
    gets = 0;
    const s1 = await loadKruR2Track(fakeEnv, TEST_TRACK_ID, undefined, Date.now(), { cache: false });
    const s2 = await loadKruR2Track(fakeEnv, TEST_TRACK_ID, undefined, Date.now(), { cache: false });
    expect(s1?.trackId).toBe(TEST_TRACK_ID);
    expect(s2?.trackId).toBe(TEST_TRACK_ID);
    expect(gets).toBe(2);
  });

  it("loads tracks, lessons, and flashcards from immutable releasePrefix and invalidates old shards on manifest swap", async () => {
    const prefix = kruReleasePrefix("v2027.01.02");
    const relTrackKey = kruTrackKey(TEST_TRACK_ID, prefix);
    const relFlashKey = kruFlashcardsKey(prefix);
    const relLessonId = "a-en-grammar";
    const relLessonKey = kruLessonKey(relLessonId, prefix);
    const relShard: KruR2TrackShard = {
      ...SAMPLE_SHARD,
      version: "v2027.01.02",
      partId: "a",
      subjectId: "a-english",
      majorId: undefined,
      questions: Array.from({ length: 5 }, (_, i) => ({
        id: `rel-en-q-${i + 1}`,
        subjectId: "a-english",
        topicId: "a-en-grammar",
        prompt: `[REL] Question ${i + 1}`,
        choices: ["A", "B", "C", "D"],
        answerIndex: 0,
        explanation: "Release explanation",
      })),
    };
    const relFlashcards: KruR2FlashcardsFile = {
      ...SAMPLE_FLASHCARDS,
      version: "v2027.01.02",
      cards: [
        {
          id: "fc-rel-1",
          subjectId: "a-english",
          topicId: "a-en-grammar",
          front: "Release card",
          back: "Release answer",
        },
      ],
    };
    const relManifest: KruR2Manifest = {
      ...SAMPLE_MANIFEST,
      version: "v2027.01.02",
      updatedAt: "2027-01-02T01:00:00.000Z",
      releasePrefix: prefix,
      tracks: [
        {
          ...SAMPLE_MANIFEST.tracks[0]!,
          key: relTrackKey,
          partId: "a",
          subjectId: "a-english",
          majorId: undefined,
          questionCount: 5,
        },
      ],
      flashcardCount: 1,
      lessonCount: 1,
      lessons: [
        {
          id: relLessonId,
          partId: "a",
          subjectId: "a-english",
          order: 1,
          title: "Release Grammar",
          description: "rel",
          topicIds: ["a-en-grammar"],
          ready: true,
        },
      ],
    };
    const relLesson: KruR2LessonFile = {
      version: "v2027.01.02",
      lessonId: relLessonId,
      updatedAt: "2027-01-02T01:00:00.000Z",
      doc: {
        id: relLessonId,
        version: 1,
        title: "Release Grammar",
        subtitle: "สรุปไวยากรณ์จาก release prefix",
        kicker: "บทเรียน · ภาษาอังกฤษ",
        sections: [{ id: "sec-1", title: "Intro", blocks: [{ type: "paragraph", text: "From release prefix." }] }],
        quiz: relShard.questions.map((q) => q.id),
      },
    };
    try {
      await env.KRU_CONTENT_R2!.put(relTrackKey, JSON.stringify(relShard));
      await env.KRU_CONTENT_R2!.put(relFlashKey, JSON.stringify(relFlashcards));
      await env.KRU_CONTENT_R2!.put(relLessonKey, JSON.stringify(relLesson));
      await env.KRU_CONTENT_R2!.put(KRU_R2_MANIFEST_KEY, JSON.stringify(SAMPLE_MANIFEST));
      resetKruR2Cache();

      // Warm cache with kru/live manifest first (expires before now).
      const now = Date.now();
      const liveM = await loadKruR2Manifest(env, now - 40_000);
      expect(liveM?.releasePrefix).toBeUndefined();

      // Swap manifest to kru/releases/v2027.01.02 after TTL expiry -> must invalidate and serve release shards.
      await env.KRU_CONTENT_R2!.put(KRU_R2_MANIFEST_KEY, JSON.stringify(relManifest));
      const swappedM = await loadKruR2Manifest(env, now);
      expect(swappedM?.releasePrefix).toBe(prefix);

      const { client } = await signUp();
      const fc = await client.get<KruFlashcardsResponse>("/api/kru/flashcards?part=a");
      expect(fc.status).toBe(200);
      expect(fc.body.cards[0]?.id).toBe("fc-rel-1");
      const lesson = await client.get<KruLessonResponse>(`/api/kru/lessons/${relLessonId}`);
      expect(lesson.status).toBe(200);
      expect(lesson.body.doc.title).toBe("Release Grammar");
      const track = await loadKruR2Track(env, TEST_TRACK_ID, relManifest.tracks[0], now, { prefix });
      expect(track?.questions[0]?.prompt.startsWith("[REL] ")).toBe(true);
    } finally {
      await env.KRU_CONTENT_R2!.delete([relTrackKey, relFlashKey, relLessonKey]);
      resetKruR2Cache();
    }
  });
});
