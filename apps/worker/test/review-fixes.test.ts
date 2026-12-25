/**
 * Fixes for the backend review of commit 4caf183:
 * 1. partial answer sets scored as perfect;
 * 2. unlocks and progression were trusted from the client;
 * 3. question reports could be flooded;
 * 4. the summary scanned every attempt (scale benchmark with a 5,000-attempt user).
 */
import { createExecutionContext, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { countingD1 } from "../src/counting-d1";
import { detectSlipImageType, readBytesLimited, readJsonLimited, readTextLimited } from "../src/http";
import worker from "../src/index";
import { REPORTS_PER_DAY } from "../src/progress-do";
import { ORIGIN, answersFor, attempt, exam, mock1Pack, signInGuest, unit, userProgress, validProfile } from "./helpers";

const DAY_MS = 86_400_000;
const PLACEMENT_IDS = exam.placement!;
const MOCK_IDS = mock1Pack.questions.map((q) => q.id);
const ALL_PRACTICE = (exam.subjects ?? []).flatMap((s) => s.units.flatMap((u) => u.questionIds));

describe("review 1: an answer set must be the whole set", () => {
	it.each<[string, () => ReturnType<typeof attempt>, string]>([
		["1 of 10 placement questions", () => attempt("placement", "placement", answersFor(PLACEMENT_IDS.slice(0, 1))), "answers_missing"],
		["9 of 10 placement questions", () => attempt("placement", "placement", answersFor(PLACEMENT_IDS.slice(1))), "answers_missing"],
		["half of the mock exam", () => attempt("mock", "mock-1", answersFor(MOCK_IDS.slice(0, 15))), "answers_missing"],
		["a mock question twice", () => attempt("mock", "mock-1", answersFor([MOCK_IDS[0]!, ...MOCK_IDS.slice(0, -1)])), "answers_duplicate"],
		["a drill of 21 questions", () => attempt("drill", "drill", answersFor(ALL_PRACTICE.slice(0, 21))), "answers_too_many"],
		["a drill with a repeated question", () => attempt("drill", "drill", answersFor([ALL_PRACTICE[0]!, ALL_PRACTICE[0]!])), "answers_duplicate"],
	])("rejects %s", async (_label, make, error) => {
		const guest = await signInGuest();
		const res = await guest.post("/api/attempts", make());
		expect(res.status).toBe(400);
		expect(res.body).toEqual({ error });
		const p = await guest.progress();
		expect(p.totals.attempts).toBe(0);
		expect(p.profile?.unlocked ?? {}).toEqual({});
	});

	it("scores unanswered questions of a full set as wrong (1 of 5 answered = 20%, no stars)", async () => {
		const guest = await signInGuest();
		const ids = unit("ana-u1").questionIds;
		const answers = answersFor(ids).map((a, i) => (i === 0 ? a : { ...a, choice: null }));
		const res = await guest.record(attempt("lesson", "ana-u1", answers));
		expect(res.attempt).toMatchObject({ total: 5, correct: 1, pct: 20 });
		expect((await guest.progress()).units["ana-u1"]).toMatchObject({ bestPct: 20, stars: 0 });
	});

	it("still accepts a drill of a few questions from the pool", async () => {
		const guest = await signInGuest();
		const res = await guest.record(attempt("drill", "drill", answersFor(ALL_PRACTICE.slice(0, 3))));
		expect(res.attempt).toMatchObject({ total: 3, correct: 3 });
	});
});

describe("review 2: unlocks and progression belong to the server", () => {
	it("ignores unlocked and placementPct sent with the profile", async () => {
		const guest = await signInGuest();
		const res = await guest.put("/api/profile", { ...validProfile, unlocked: { analytic: 20, english: 20 }, placementPct: 100 });
		expect(res.status).toBe(200);
		const p = await guest.progress();
		expect(p.profile).toMatchObject({ ...validProfile, unlocked: {}, placementPct: null });
	});

	it("rejects a lesson for a locked unit with 409, and opens units by passing them", async () => {
		const guest = await signInGuest();
		await guest.put("/api/profile", { ...validProfile, unlocked: { analytic: 20 } });
		const u2 = unit("ana-u2").questionIds;
		const u3 = unit("ana-u3").questionIds;

		let res = await guest.post("/api/attempts", attempt("lesson", "ana-u3", answersFor(u3)));
		expect(res.status).toBe(409);
		expect(res.body).toEqual({ error: "unit_locked" });

		// Failing unit 1 (40%) does not open unit 2; passing it does.
		const u1 = unit("ana-u1").questionIds;
		await guest.record(attempt("lesson", "ana-u1", answersFor(u1, new Set(u1.slice(0, 3)))));
		res = await guest.post("/api/attempts", attempt("lesson", "ana-u2", answersFor(u2)));
		expect(res.status).toBe(409);
		await guest.record(attempt("lesson", "ana-u1", answersFor(u1)));
		await guest.record(attempt("lesson", "ana-u2", answersFor(u2)));
		// A passed unit can be replayed.
		await guest.record(attempt("lesson", "ana-u1", answersFor(u1)));

		const p = await guest.progress();
		expect(Object.keys(p.units).sort()).toEqual(["ana-u1", "ana-u2"]);
		expect(p.totals.attempts).toBe(4);
	});

	it("opens units skipped by a placement quiz scored on the server", async () => {
		const guest = await signInGuest();
		await guest.record(attempt("placement", "placement", answersFor(PLACEMENT_IDS)));
		const p = await guest.progress();
		const skipped = p.profile!.unlocked.analytic!;
		expect(skipped).toBeGreaterThan(0);
		const units = exam.subjects!.find((s) => s.id === "analytic")!.units;
		// Every skipped unit and the one after them are open; the next one is not.
		for (const u of units.slice(0, skipped + 1)) await guest.record(attempt("lesson", u.id, answersFor(u.questionIds, new Set(u.questionIds))));
		const locked = units[skipped + 1];
		if (locked) {
			const res = await guest.post("/api/attempts", attempt("lesson", locked.id, answersFor(locked.questionIds)));
			expect(res.status).toBe(409);
		}
	});
});

describe("review 3: question reports are bounded", () => {
	const report = (questionId: string) => ({ questionId, reason: "unclear", note: "x" });

	it("rejects question IDs that are not in the packs", async () => {
		const guest = await signInGuest();
		for (const id of ["nope-001", "x".repeat(30), ""]) {
			const res = await guest.post("/api/reports", report(id));
			expect(res.status).toBe(400);
		}
	});

	it("keeps one report per user and question (a new one replaces the old)", async () => {
		const guest = await signInGuest();
		expect((await guest.post("/api/reports", report("ana-001"))).status).toBe(201);
		const again = await guest.post("/api/reports", { questionId: "ana-001", reason: "typo", note: "second" });
		expect(again.status).toBe(200);
		const { id } = await guest.me();
		const dump = await userProgress(id).exportData();
		expect(dump.reports).toHaveLength(1);
		expect(dump.reports[0]).toMatchObject({ question_id: "ana-001", reason: "typo", note: "second" });
	});

	it(`limits new reports to ${REPORTS_PER_DAY} a day per user`, async () => {
		const guest = await signInGuest();
		for (const id of ALL_PRACTICE.slice(0, REPORTS_PER_DAY)) expect((await guest.post("/api/reports", report(id))).status).toBe(201);
		const over = await guest.post("/api/reports", report(ALL_PRACTICE[REPORTS_PER_DAY]!));
		expect(over.status).toBe(429);
		expect(over.body).toEqual({ error: "too_many_reports" });
		// Updating an existing report is still allowed.
		expect((await guest.post("/api/reports", report(ALL_PRACTICE[0]!))).status).toBe(200);
	});

	it("drops reports older than 180 days and keeps at most 200", async () => {
		const stub = userProgress(`reports-${crypto.randomUUID()}`);
		const start = Date.now() - 170 * DAY_MS;
		// 260 reports over 13.7 days (19 a day, under the daily cap).
		for (let i = 0; i < 260; i++) {
			const outcome = await stub.addReport({ id: `r${i}`, questionId: `q-${i}`, reason: "typo", note: null, createdAt: start + i * (DAY_MS / 19) });
			expect(outcome).toBe("created");
		}
		let dump = await stub.exportData();
		expect(dump.reports).toHaveLength(200);
		expect(dump.reports.some((r) => r.id === "r0")).toBe(false);

		// A report 30 days later: everything older than 180 days is gone.
		await stub.addReport({ id: "late", questionId: "q-late", reason: "typo", note: null, createdAt: start + 30 * DAY_MS });
		dump = await stub.exportData();
		const cutoff = start + 30 * DAY_MS - 180 * DAY_MS;
		expect(dump.reports.every((r) => r.created_at >= cutoff)).toBe(true);
	});
});

describe("review 4: the summary reads a bounded number of rows", () => {
	it("a user with 5,000 attempts over 800 days", async () => {
		const userId = `heavy-${crypto.randomUUID()}`;
		const stub = userProgress(userId);
		const now = Date.now();
		const ids = ALL_PRACTICE.slice(0, 10);
		const byTopic = JSON.stringify([{ topicId: "analytic.series", subjectId: "analytic", correct: 7, total: 10 }]);
		const bySubject = JSON.stringify([{ subjectId: "analytic", correct: 7, total: 10, pct: 70 }]);
		const answers = JSON.stringify(ids.map((id, i) => [id, 0, i < 7 ? 1 : 0, 1000]));
		const attempts = Array.from({ length: 5000 }, (_, i) => {
			const finished = now - Math.floor(i / 6.25) * DAY_MS - 60_000; // 6-7 sets a day, 800 days
			return {
				id: `a${i}`,
				kind: i % 50 === 0 ? "mock" : "drill",
				exam_id: "ocsc-a-bachelor",
				set_id: i % 50 === 0 ? "mock-1" : "drill",
				started_at: finished - 600_000,
				finished_at: finished,
				day: new Date(finished + 7 * 3600_000).toISOString().slice(0, 10),
				duration_sec: 600,
				total: 10,
				correct: 7,
				pct: 70,
				xp: 70,
				by_subject: bySubject,
				by_topic: byTopic,
				answers,
			};
		});
		const t0 = performance.now();
		const { attemptsAdded } = await stub.importData({ version: 1, profile: null, attempts, reports: [] }, now);
		const importMs = performance.now() - t0;
		expect(attemptsAdded).toBe(5000);

		const t1 = performance.now();
		const summary = await stub.getSummary(userId, now);
		const summaryMs = performance.now() - t1;
		const { rowsRead } = await stub.summaryCost(userId, now);
		console.log(`[bench] 5,000 attempts: import ${importMs.toFixed(0)} ms, summary ${summaryMs.toFixed(1)} ms, ${rowsRead} rows read`);

		expect(summary.totals).toEqual({ questions: 50_000, correct: 35_000, seconds: 3_000_000, attempts: 5000, mocks: 100 });
		expect(summary.xp).toBe(350_000);
		expect(summary.streak.current).toBe(800);
		expect(summary.streak.longest).toBe(800);
		expect(summary.recentMocks).toHaveLength(5);
		// Bounded by the active days in the streak window (800 here), not by the 5,000 attempts.
		expect(rowsRead).toBeLessThan(1_000);

		// Per-question detail is trimmed to the latest 1,000 attempts; aggregates stay.
		const detailed = await runInDurableObject(stub, (_instance, state) =>
			state.storage.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM attempts WHERE answers != '[]'`).one().n,
		);
		expect(detailed).toBeLessThanOrEqual(1_000 + 100);
	});

	it("migrates a version-1 object: running totals are built from its attempts", async () => {
		const guest = await signInGuest();
		const u1 = unit("ana-u1").questionIds;
		await guest.record(attempt("lesson", "ana-u1", answersFor(u1)));
		await guest.record(attempt("drill", "drill", answersFor(ALL_PRACTICE.slice(5, 8), new Set([ALL_PRACTICE[5]!]))));
		const before = await guest.progress();
		const { id } = await guest.me();

		// Turn the object back into a version-1 one: no totals table, schema_version 1.
		await runInDurableObject(userProgress(id), (instance, state) => {
			state.storage.sql.exec(`DROP TABLE totals`);
			state.storage.sql.exec(`UPDATE meta SET value = '1' WHERE key = 'schema_version'`);
			(instance as unknown as { schemaReady: boolean }).schemaReady = false;
		});
		const after = await guest.progress();
		expect(after.totals).toEqual(before.totals);
		expect(after.xp).toBe(before.xp);
		expect(after.streak).toEqual(before.streak);
	});
});

describe("sprint 1 hardening", () => {
	it("readTextLimited cancels the stream on overflow and readJsonLimited handles empty/invalid JSON", async () => {
		let canceled = false;
		const stream = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new Uint8Array(100));
				controller.enqueue(new Uint8Array(100));
			},
			cancel() {
				canceled = true;
			},
		});
		const req = new Request(`${ORIGIN}/test`, { method: "POST", body: stream });
		expect(await readTextLimited(req, 50)).toEqual({ ok: false, tooLarge: true });
		expect(canceled).toBe(true);

		expect(await readJsonLimited(new Request(`${ORIGIN}/test`, { method: "POST", body: "" }), 50, { empty: true })).toEqual({
			ok: true,
			data: { empty: true },
		});
		expect(await readJsonLimited(new Request(`${ORIGIN}/test`, { method: "POST", body: "{" }), 50)).toEqual({
			ok: false,
			tooLarge: false,
		});
	});

	it("rejects Sec-Fetch-Site: cross-site on mutating API requests", async () => {
		const guest = await signInGuest();
		const res = await guest.request("PUT", "/api/profile", validProfile, { headers: { "sec-fetch-site": "cross-site" } });
		expect(res.status).toBe(403);
		expect(res.body).toEqual({ error: "cross_site_forbidden" });
	});

	it("exposes emailVerification on GET /api/features", async () => {
		const guest = await signInGuest();
		const res = await guest.get<{ emailVerification?: boolean }>("/api/features");
		expect(res.status).toBe(200);
		expect(res.body.emailVerification).toBe(false);
	});

	it("PUT /api/admin/kru-settings requires SETTINGS_WRITE_TOKEN (not REPORTS_READ_TOKEN) and accepts sessions & learning", async () => {
		type WorkerEnv = Parameters<typeof worker.fetch>[1] & { SETTINGS_WRITE_TOKEN?: string };
		type IncomingRequest = Parameters<typeof worker.fetch>[0];
		const put = async (extra: Partial<WorkerEnv>, auth: string | undefined, body: unknown) => {
			const ctx = createExecutionContext();
			Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
			const headers: Record<string, string> = { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) };
			const res = await worker.fetch(
				new Request(`${ORIGIN}/api/admin/kru-settings`, { method: "PUT", headers, body: JSON.stringify(body) }) as IncomingRequest,
				{ ...(env as unknown as WorkerEnv), ...extra },
				ctx,
			);
			await waitOnExecutionContext(ctx);
			return res;
		};
		// REPORTS_READ_TOKEN alone does NOT grant write access (404).
		expect((await put({ REPORTS_READ_TOKEN: "r" }, "Bearer r", { key: "sessions", value: { maxDevices: 3 } })).status).toBe(404);
		// Wrong token gets 401.
		expect((await put({ SETTINGS_WRITE_TOKEN: "w" }, "Bearer r", { key: "sessions", value: { maxDevices: 3 } })).status).toBe(401);
		// Accepts sessions and learning with valid SETTINGS_WRITE_TOKEN.
		expect((await put({ SETTINGS_WRITE_TOKEN: "w" }, "Bearer w", { key: "sessions", value: { maxDevices: 3 } })).status).toBe(200);
		expect(
			(await put({ SETTINGS_WRITE_TOKEN: "w" }, "Bearer w", { key: "learning", value: { dailyPlanSize: 12, subjectPassPct: { thai: 65 } } })).status,
		).toBe(200);
	});

	it("readBytesLimited enforces byte caps and detectSlipImageType validates magic bytes", async () => {
		let canceled = false;
		const stream = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new Uint8Array(60));
				controller.enqueue(new Uint8Array(60));
			},
			cancel() {
				canceled = true;
			},
		});
		expect(await readBytesLimited(new Request(`${ORIGIN}/test`, { method: "POST", body: stream }), 50)).toEqual({ ok: false, tooLarge: true });
		expect(canceled).toBe(true);

		expect(detectSlipImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00]))).toBe("image/jpeg");
		expect(detectSlipImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
		expect(detectSlipImageType(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]))).toBe("image/webp");
		expect(detectSlipImageType(new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]))).toBe("image/heic");
		expect(detectSlipImageType(new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0, 0, 0, 0, 0x61, 0x76, 0x69, 0x66]))).toBe("image/heic");
		expect(detectSlipImageType(new TextEncoder().encode("<svg></svg>"))).toBeNull();
		expect(detectSlipImageType(new TextEncoder().encode("<html>hi</html>"))).toBeNull();
		expect(detectSlipImageType(new Uint8Array())).toBeNull();
	});

	it("countingD1 counts statement executions without double-counting prepare() and batch()", async () => {
		const { db, count } = countingD1(env.DB);
		const s1 = db.prepare("SELECT 1 AS a");
		const s2 = db.prepare("SELECT ? AS b").bind(2);
		expect(count()).toBe(0);
		await db.batch([s1, s2]);
		expect(count()).toBe(2);
		await db.prepare("SELECT 3 AS c").first();
		expect(count()).toBe(3);
	});
});
