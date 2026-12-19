import {
  KRU_R2_FLASHCARDS_KEY,
  KRU_R2_MANIFEST_KEY,
  type KruCatalogResponse,
  type KruFlashcardsResponse,
  type KruMeResponse,
  type KruMistakesResponse,
  type KruOpenAttemptResponse,
  type KruR2FlashcardsFile,
  type KruR2Manifest,
  type KruR2TrackShard,
  type KruResultResponse,
  type Question,
  kruTrackKey,
} from "@beeready/shared";
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { resetKruR2Cache } from "../src/kru/content-r2";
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
    const { client } = await signUp();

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

  it("filters flashcards by part, majorId, categoryId, limit and offset", async () => {
    await seedR2();
    const { client } = await signUp();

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
});
