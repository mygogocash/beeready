import type { DataExport, DeleteAccountResponse } from "@beeready/shared";
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { UserProgress } from "../src/progress-do";
import { PER_USER_TABLES, deleteAccount, finishPurges } from "../src/user-deletion";
import { type FakeGoogle, createFakeGoogle, mockGoogleCerts, signGoogleIdToken } from "./google";
import {
	Client,
	answersFor,
	attempt,
	mock1Pack,
	practicePacks,
	signInGuest,
	unit,
	userProgress,
	validProfile,
} from "./helpers";

const ns = exports.UserProgress as unknown as DurableObjectNamespace<UserProgress>;

let google: FakeGoogle;
beforeAll(async () => {
	google = await createFakeGoogle();
});
beforeEach(() => {
	mockGoogleCerts([google.publicJwk]);
});
afterEach(() => {
	vi.restoreAllMocks();
});

const CONFIRM = { confirm: "ลบ" };

/** Signs `client` in with (fake) Google: a new Google user, or the same one again for a known tag. */
async function signInGoogle(client: Client, tag: string): Promise<string> {
	const token = await signGoogleIdToken(google, { sub: `3000${tag}`, email: `account-${tag}@example.com`, name: `Account ${tag}` });
	const res = await client.post("/api/auth/sign-in/social", { provider: "google", idToken: { token } });
	expect(res.status, JSON.stringify(res.body)).toBe(200);
	return res.body.user.id as string;
}

/** Profile, a lesson, a mock exam and a report: data in every table of the progress object. */
async function addProgress(client: Client) {
	await client.put("/api/profile", validProfile);
	await client.record(attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds, new Set(["ana-003"]))));
	await client.record(attempt("mock", "mock-1", answersFor(mock1Pack.questions.map((q) => q.id))));
	const report = await client.post("/api/reports", { questionId: "ana-003", reason: "unclear", note: "ตัวเลือกกำกวม" });
	expect(report.status).toBe(201);
}

async function d1Rows(userId: string) {
	const count = async (sql: string) => (await env.DB.prepare(sql).bind(userId).first<{ n: number }>())!.n;
	return {
		user: await count("SELECT count(*) AS n FROM user WHERE id = ?"),
		session: await count("SELECT count(*) AS n FROM session WHERE user_id = ?"),
		account: await count("SELECT count(*) AS n FROM account WHERE user_id = ?"),
		queued: await count("SELECT count(*) AS n FROM guest_purge WHERE user_id = ?"),
	};
}

/**
 * Everything in the user's progress object, table by table, straight from its SQLite storage (not
 * through the export). erase() drops every table; an object opened again recreates them empty.
 */
async function progressStorage(userId: string) {
	return runInDurableObject(userProgress(userId), (_instance, state) => {
		const sql = state.storage.sql;
		const tables = sql
			.exec<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'`)
			.toArray()
			.map((t) => t.name);
		const rows: Record<string, number> = {};
		for (const t of tables) rows[t] = sql.exec<{ n: number }>(`SELECT count(*) AS n FROM ${t}`).one().n;
		const metaKeys = tables.includes("meta") ? sql.exec<{ key: string }>(`SELECT key FROM meta ORDER BY key`).toArray().map((m) => m.key) : [];
		const totals = tables.includes("totals") ? sql.exec<Record<string, number>>(`SELECT xp, questions, attempts FROM totals`).toArray() : [];
		return { tables, rows, metaKeys, totals };
	});
}

/** No user data left: no tables at all, or (once reopened) empty ones with only the schema version. */
async function expectProgressErased(userId: string) {
	const s = await progressStorage(userId);
	if (s.tables.length === 0) return;
	expect(s.metaKeys).toEqual(["schema_version"]);
	expect(s.totals).toEqual([{ xp: 0, questions: 0, attempts: 0 }]);
	for (const [table, n] of Object.entries(s.rows)) {
		if (table === "meta" || table === "totals") continue;
		expect(n, `${table} rows`).toBe(0);
	}
}

describe("delete my account", () => {
	it("a guest: deletes the D1 user and sessions and erases the progress object, then signs the browser out", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		await addProgress(guest);
		expect((await progressStorage(id)).rows.attempts).toBe(2);

		const res = await guest.post<DeleteAccountResponse>("/api/account/delete", CONFIRM);
		expect(res.status, JSON.stringify(res.body)).toBe(200);
		expect(res.body).toEqual({ ok: true, progressErased: true });
		expect(res.headers.get("cache-control")).toBe("private, no-store");

		expect(await d1Rows(id)).toEqual({ user: 0, session: 0, account: 0, queued: 0 });
		await expectProgressErased(id);
		// The response expired the session cookies: this browser is signed out, even within the
		// 5-minute cookie cache, and starts again as a new guest.
		expect(guest.cookies.size).toBe(0);
		expect((await guest.get("/api/me")).body.user).toBeNull();
		const again = await guest.post("/api/auth/sign-in/anonymous");
		expect(again.status).toBe(200);
		expect((await guest.me()).id).not.toBe(id);
	});

	it("a Google user: deletes the user, every session (all devices) and the Google account link", async () => {
		const phone = new Client();
		const id = await signInGoogle(phone, "g1");
		await addProgress(phone);
		const laptop = new Client();
		expect(await signInGoogle(laptop, "g1")).toBe(id);
		expect(await d1Rows(id)).toEqual({ user: 1, session: 2, account: 1, queued: 0 });

		const res = await phone.post<DeleteAccountResponse>("/api/account/delete", CONFIRM);
		expect(res.status, JSON.stringify(res.body)).toBe(200);
		expect(await d1Rows(id)).toEqual({ user: 0, session: 0, account: 0, queued: 0 });
		await expectProgressErased(id);

		// The laptop still has a 5-minute session cookie cache. It can read (an empty account) for
		// those minutes, but cannot write anything back for the deleted user.
		expect((await laptop.put("/api/profile", validProfile)).status).toBe(401);
		const lesson = attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds));
		expect((await laptop.post("/api/attempts", lesson)).status).toBe(401);
		expect((await laptop.post("/api/reports", { questionId: "ana-003", reason: "typo" })).status).toBe(401);
		expect((await laptop.post("/api/progress/reset", {})).status).toBe(401);
		expect((await laptop.get("/api/account/export")).status).toBe(401);
		expect((await laptop.post("/api/account/delete", CONFIRM)).status).toBe(401);
		await laptop.get("/api/progress");
		await expectProgressErased(id);

		// Signing in with the same Google account again makes a new, empty user.
		const back = new Client();
		const newId = await signInGoogle(back, "g1");
		expect(newId).not.toBe(id);
		expect((await back.progress()).totals.attempts).toBe(0);
	});

	it("needs the typed confirmation, and a same-origin request", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		await addProgress(guest);
		for (const body of [undefined, {}, { confirm: "" }, { confirm: "delete" }, { confirm: "ลบบัญชี" }, { confirm: 1 }]) {
			const res = await guest.post("/api/account/delete", body);
			expect(res.status, JSON.stringify(body)).toBe(400);
			expect(res.body).toEqual({ error: "confirm_required" });
		}
		expect((await guest.post("/api/account/delete", CONFIRM, { origin: "https://evil.example" })).status).toBe(403);
		expect((await new Client().post("/api/account/delete", CONFIRM)).status).toBe(401);
		expect(await d1Rows(id)).toMatchObject({ user: 1, session: 1 });
		expect((await progressStorage(id)).rows.attempts).toBe(2);

		// Spaces around the word are fine.
		expect((await guest.post("/api/account/delete", { confirm: " ลบ " })).status).toBe(200);
		expect(await d1Rows(id)).toMatchObject({ user: 0 });
	});

	it("is idempotent: a repeated request (lost response, old cookies) changes nothing and gets 401", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		await addProgress(guest);
		// The browser that never saw the response still sends the old cookies.
		const stale = new Client();
		for (const [k, v] of guest.cookies) stale.cookies.set(k, v);

		expect((await guest.post("/api/account/delete", CONFIRM)).status).toBe(200);
		const repeat = await stale.post("/api/account/delete", CONFIRM);
		expect(repeat.status).toBe(401);
		expect(await d1Rows(id)).toEqual({ user: 0, session: 0, account: 0, queued: 0 });
		await expectProgressErased(id);

		// The deletion itself can run again: nothing left in D1, the object erased again.
		expect(await deleteAccount(env.DB, ns, id)).toEqual({ usersDeleted: 0, progressErased: true });
		expect(await d1Rows(id)).toEqual({ user: 0, session: 0, account: 0, queued: 0 });
	});

	it("is crash-safe: if the progress object cannot be erased now, the daily job erases it", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		await addProgress(guest);
		const failing: DurableObjectNamespace<UserProgress> = {
			...ns,
			getByName: (name: string) =>
				name === id ? ({ erase: () => Promise.reject(new Error("unavailable")) } as never) : ns.getByName(name),
		} as never;

		// D1 is deleted in one transaction with the queue row; the erase (and its one retry) fails.
		expect(await deleteAccount(env.DB, failing, id)).toEqual({ usersDeleted: 1, progressErased: false });
		expect(await d1Rows(id)).toEqual({ user: 0, session: 0, account: 0, queued: 1 });
		expect((await progressStorage(id)).rows.attempts).toBe(2);

		// The Cron Trigger finishes it, whatever the guest clean-up's dry-run flag, and logs counts only.
		const log = vi.spyOn(console, "log");
		const worker = exports.default as unknown as { scheduled(o: { cron: string; scheduledTime: number }): Promise<unknown> };
		await worker.scheduled({ cron: "17 20 * * *", scheduledTime: Date.now() });
		expect(await d1Rows(id)).toEqual({ user: 0, session: 0, account: 0, queued: 0 });
		await expectProgressErased(id);
		const lines = log.mock.calls.map((c) => String(c[0]));
		expect(lines.map((l) => JSON.parse(l)).find((l) => l.event === "purge_queue")).toEqual({
			event: "purge_queue",
			erased: 1,
			eraseFailed: 0,
			skipped: 0,
		});
		for (const l of lines) expect(l).not.toContain(id);
	});

	it("the API answers 200 even when the erase is left to the daily job, and says so", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		await addProgress(guest);
		// The erase fails inside the Worker: the object's erase() rejects for this user only.
		const erase = vi.spyOn((await import("../src/progress-do")).UserProgress.prototype, "erase");
		erase.mockRejectedValue(new Error("unavailable"));
		const res = await guest.post<DeleteAccountResponse>("/api/account/delete", CONFIRM);
		erase.mockRestore();
		expect(res.status).toBe(200);
		expect(res.body).toEqual({ ok: true, progressErased: false });
		expect(await d1Rows(id)).toMatchObject({ user: 0, session: 0, queued: 1 });

		expect(await finishPurges(env.DB, ns)).toEqual({ erased: 1, eraseFailed: 0, skipped: 0 });
		expect(await d1Rows(id)).toMatchObject({ queued: 0 });
		await expectProgressErased(id);
	});

	it("deletes the rows of every per-user D1 table registered in PER_USER_TABLES (e.g. the weekly ranking)", async () => {
		await env.DB.prepare("CREATE TABLE IF NOT EXISTS ranking_entry_test (user_id TEXT NOT NULL, week TEXT NOT NULL, xp INTEGER NOT NULL)").run();
		const tables = PER_USER_TABLES as { table: string; column: string }[];
		tables.push({ table: "ranking_entry_test", column: "user_id" });
		try {
			const leaving = await signInGuest();
			const leavingId = (await leaving.me()).id;
			const staying = await signInGuest();
			const stayingId = (await staying.me()).id;
			await env.DB.batch(
				[leavingId, leavingId, stayingId].map((u, i) =>
					env.DB.prepare("INSERT INTO ranking_entry_test (user_id, week, xp) VALUES (?, ?, ?)").bind(u, `2026-W5${i}`, 100),
				),
			);

			expect((await leaving.post("/api/account/delete", CONFIRM)).status).toBe(200);
			const left = await env.DB.prepare("SELECT user_id FROM ranking_entry_test").all<{ user_id: string }>();
			expect(left.results.map((r) => r.user_id)).toEqual([stayingId]);
		} finally {
			tables.pop();
			await env.DB.prepare("DROP TABLE ranking_entry_test").run();
		}
	});
});

describe("download my data", () => {
	/** Every explanation in the source packs: none may appear in an export. */
	const explanations = [...practicePacks, mock1Pack].flatMap((p) => p.questions.map((q) => q.explanation)).filter((e) => e.length > 20);

	it("a guest: profile, stats, attempts with their answers, and reports, as a JSON download", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		await addProgress(guest);

		const res = await guest.get<DataExport>("/api/account/export");
		expect(res.status, JSON.stringify(res.body)).toBe(200);
		expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
		expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="beeready-data-\d{4}-\d{2}-\d{2}\.json"$/);
		expect(res.headers.get("cache-control")).toBe("private, no-store");
		const data = res.body;

		expect(data).toMatchObject({ format: "beeready-data-export", version: 1 });
		expect(data.about).toContain("BeeReady");
		expect(new Date(data.exportedAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
		expect(data.account).toMatchObject({ id, isGuest: true, email: null, name: "ผู้เยี่ยมชม", signInMethods: [] });
		expect(data.account.sessions).toHaveLength(1);
		expect(data.account.sessions[0]).toMatchObject({ current: true });
		expect(Object.keys(data.account.sessions[0]!).sort()).toEqual(["createdAt", "current", "expiresAt", "ipAddress", "updatedAt", "userAgent"]);

		expect(data.profile).toMatchObject({ examId: validProfile.examId, examDate: validProfile.examDate, dailyGoal: 20 });
		expect(data.stats.totals).toMatchObject({ attempts: 2, mocks: 1 });
		expect(data.stats.xp).toBeGreaterThan(0);
		expect(data.stats.days).toHaveLength(1);
		expect(data.stats.units.map((u) => u.unitId)).toEqual(["ana-u1"]);
		expect(data.stats.topics.length).toBeGreaterThan(0);

		expect(data.attempts.map((a) => a.kind)).toEqual(["lesson", "mock"]);
		const lesson = data.attempts[0]!;
		expect(lesson.setId).toBe("ana-u1");
		expect(lesson.answers).toHaveLength(unit("ana-u1").questionIds.length);
		expect(lesson.answers.find((a) => a.questionId === "ana-003")).toMatchObject({ correct: false, timeMs: 5000 });
		expect(lesson.answers.filter((a) => a.correct)).toHaveLength(lesson.answers.length - 1);
		for (const a of data.attempts.flatMap((x) => x.answers)) expect(Object.keys(a).sort()).toEqual(["choice", "correct", "questionId", "timeMs"]);

		expect(data.reports).toEqual([{ id: expect.any(String), questionId: "ana-003", reason: "unclear", note: "ตัวเลือกกำกวม", createdAt: expect.any(String) }]);
	});

	it("carries no answer key and no token or secret", async () => {
		const guest = await signInGuest();
		await addProgress(guest);
		const res = await guest.get("/api/account/export");
		const text = JSON.stringify(res.body);
		expect(text).not.toMatch(/answerIndex|explanation|"token"|accessToken|refreshToken|idToken|password|secret/i);
		expect(explanations.length).toBeGreaterThan(50);
		for (const e of explanations) expect(text).not.toContain(e);
		for (const value of guest.cookies.values()) expect(text).not.toContain(decodeURIComponent(value).split(".")[0]!);
	});

	it("a Google user: the real email and the Google sign-in method, without its tokens", async () => {
		const client = new Client();
		const id = await signInGoogle(client, "export");
		await client.put("/api/profile", validProfile);
		const data = (await client.get<DataExport>("/api/account/export")).body;
		expect(data.account).toMatchObject({ id, isGuest: false, email: "account-export@example.com", name: "Account export" });
		expect(data.account.signInMethods).toEqual([{ provider: "google", accountId: "3000export", createdAt: expect.any(String) }]);
		expect(data.attempts).toEqual([]);
		expect(data.reports).toEqual([]);
	});

	it("needs a session, and is rate-limited per user: 3 a minute, then 429 with Retry-After", async () => {
		expect((await new Client().get("/api/account/export")).status).toBe(401);
		const guest = await signInGuest();
		for (let i = 0; i < 3; i++) expect((await guest.get("/api/account/export")).status).toBe(200);
		const limited = await guest.get("/api/account/export");
		expect(limited.status).toBe(429);
		expect(limited.body).toEqual({ error: "too_many_exports" });
		expect(limited.headers.get("retry-after")).toBe("60");
		// Another user is not affected.
		expect((await (await signInGuest()).get("/api/account/export")).status).toBe(200);
	});

	it("reads only: exporting writes nothing to the progress object", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		await guest.get("/api/account/export");
		const s = await progressStorage(id);
		expect(s.metaKeys).toEqual(["schema_version"]);
		expect(s.rows.attempts).toBe(0);
	});
});
