import type { DataExport, DeleteAccountRequest, DeleteAccountResponse } from "@beeready/shared";
import { createExecutionContext, createScheduledController, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { moveProgress } from "../src/auth";
import worker from "../src/index";
import type { UserProgress } from "../src/progress-do";
import { PER_USER_TABLES, deleteAccount, deletionReceipt, finishPurges } from "../src/user-deletion";
import { type FakeGoogle, createFakeGoogle, mockGoogleCerts, signGoogleIdToken } from "./google";
import {
	Client,
	answersFor,
	attempt,
	inOneRateLimitWindow,
	mock1Pack,
	practicePacks,
	question,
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

/** A deletion request as the app sends it: the typed word, the confirmed account, a request ID. */
function deleteBody(userId: string, requestId: string = crypto.randomUUID()): DeleteAccountRequest {
	return { confirm: "ลบ", userId, requestId };
}

/** The error message a Durable Object call rejects with ("resolved" if it does not). */
async function rejection(call: PromiseLike<unknown>): Promise<string> {
	try {
		await call;
		return "resolved";
	} catch (e) {
		return e instanceof Error ? e.message : String(e);
	}
}

/** The export URL as the app calls it: for the account the learner is looking at. */
const exportPath = (userId: string) => `/api/account/export?userId=${encodeURIComponent(userId)}`;

/** Deletes through the API as the app does, expecting success. */
async function deleteViaApi(client: Client, userId: string, requestId?: string) {
	const res = await client.post<DeleteAccountResponse>("/api/account/delete", deleteBody(userId, requestId));
	expect(res.status, JSON.stringify(res.body)).toBe(200);
	return res;
}

/** The deletion receipts with these request IDs (D1 is shared by the tests in this file). */
async function receipts(...requestIds: string[]) {
	return (
		await env.DB.prepare("SELECT request_id, progress_erased FROM account_deletion WHERE request_id IN (SELECT value FROM json_each(?)) ORDER BY created_at")
			.bind(JSON.stringify(requestIds))
			.all<{ request_id: string; progress_erased: number }>()
	).results;
}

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
	// Two distinct finish times on one Bangkok day, the lesson first: noon and a second later,
	// yesterday in Bangkok (the server takes sets finished up to 7 days ago).
	const bangkokMidnight = Math.floor((Date.now() + 7 * 3_600_000) / 86_400_000) * 86_400_000 - 7 * 3_600_000;
	const lessonAt = bangkokMidnight - 12 * 3_600_000;
	const mockAt = lessonAt + 1_000;
	const at = (finishedAt: number) => ({ startedAt: finishedAt - 60_000, finishedAt });
	await client.record(attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds, new Set(["ana-003"])), at(lessonAt)));
	await client.record(attempt("mock", "mock-1", answersFor(mock1Pack.questions.map((q) => q.id)), at(mockAt)));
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
 * through the export). eraseDeleted() drops every table and leaves only the tombstone.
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

/** No user data left: the object holds only its tombstone (one row: the deletion time). */
async function expectProgressErased(userId: string) {
	const s = await progressStorage(userId);
	expect(s.tables).toEqual(["tombstone"]);
	expect(s.rows).toEqual({ tombstone: 1 });
}

describe("delete my account", () => {
	it("a guest: deletes the D1 user and sessions and erases the progress object, then signs the browser out", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		await addProgress(guest);
		expect((await progressStorage(id)).rows.attempts).toBe(2);

		const requestId = crypto.randomUUID();
		const res = await deleteViaApi(guest, id, requestId);
		expect(res.body).toEqual({ ok: true, progressErased: true });
		expect(res.headers.get("cache-control")).toBe("private, no-store");

		expect(await d1Rows(id)).toEqual({ user: 0, session: 0, account: 0, queued: 0 });
		// The receipt holds the request ID and the outcome, nothing about the user.
		expect(await receipts(requestId)).toEqual([{ request_id: requestId, progress_erased: 1 }]);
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

		await deleteViaApi(phone, id);
		expect(await d1Rows(id)).toEqual({ user: 0, session: 0, account: 0, queued: 0 });
		await expectProgressErased(id);

		// The laptop still has a 5-minute session cookie cache. Whatever it sends gets 401: writes
		// check the session in D1, and the erased object refuses even reads.
		expect((await laptop.get("/api/progress")).status).toBe(401);
		expect((await laptop.put("/api/profile", validProfile)).status).toBe(401);
		const lesson = attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds));
		expect((await laptop.post("/api/attempts", lesson)).status).toBe(401);
		expect((await laptop.post("/api/reports", { questionId: "ana-003", reason: "typo" })).status).toBe(401);
		expect((await laptop.post("/api/progress/reset", {})).status).toBe(401);
		expect((await laptop.get(exportPath(id))).status).toBe(401);
		// A practice check records the reveal for the AI tutor, and the tutor reads it: the erased
		// object refuses both, so neither answers.
		expect((await laptop.get("/api/check?q=ana-003&c=0")).status).toBe(401);
		expect((await laptop.post("/api/tutor", { questionId: "ana-003", kind: "explain" })).status).toBe(401);
		await expectProgressErased(id);
		// Its own delete attempt (a new request) finds no session: 401, and its cookies are cleared.
		expect((await laptop.post("/api/account/delete", deleteBody(id))).status).toBe(401);
		expect(laptop.cookies.size).toBe(0);

		// Signing in with the same Google account again makes a new, empty user.
		const back = new Client();
		const newId = await signInGoogle(back, "g1");
		expect(newId).not.toBe(id);
		expect((await back.progress()).totals.attempts).toBe(0);
	});

	it("needs the typed confirmation, the confirmed account, a request ID and a same-origin request", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		await addProgress(guest);
		const good = deleteBody(id);
		for (const body of [undefined, {}, { ...good, confirm: "" }, { ...good, confirm: "delete" }, { ...good, confirm: "ลบบัญชี" }, { ...good, confirm: 1 }]) {
			const res = await guest.post("/api/account/delete", body);
			expect(res.status, JSON.stringify(body)).toBe(400);
			expect(res.body).toEqual({ error: "confirm_required" });
		}
		for (const body of [{ confirm: "ลบ" }, { ...good, userId: "" }, { ...good, requestId: undefined }, { ...good, requestId: "short" }, { ...good, requestId: "x".repeat(65) }, { ...good, requestId: "has space in it 123" }]) {
			const res = await guest.post("/api/account/delete", body);
			expect(res.status, JSON.stringify(body)).toBe(400);
			expect(res.body).toEqual({ error: "invalid_request" });
		}
		expect((await guest.post("/api/account/delete", good, { origin: "https://evil.example" })).status).toBe(403);
		expect((await new Client().post("/api/account/delete", good)).status).toBe(401);
		expect(await d1Rows(id)).toMatchObject({ user: 1, session: 1 });
		expect((await progressStorage(id)).rows.attempts).toBe(2);

		// Spaces around the word are fine.
		expect((await guest.post("/api/account/delete", { ...good, confirm: " ลบ " })).status).toBe(200);
		expect(await d1Rows(id)).toMatchObject({ user: 0 });
	});

	it("deletes only the account the learner confirmed: another account in the same browser gets 409", async () => {
		// The account screen showed (and the learner confirmed) the first guest; meanwhile another
		// tab replaced the session with a second account.
		const shown = await signInGuest();
		const shownId = (await shown.me()).id;
		const now = await signInGuest();
		const nowId = (await now.me()).id;
		await addProgress(now);

		const res = await now.post("/api/account/delete", deleteBody(shownId));
		expect(res.status).toBe(409);
		expect(res.body).toEqual({ error: "account_changed" });
		expect(await d1Rows(nowId)).toMatchObject({ user: 1, session: 1, queued: 0 });
		expect((await progressStorage(nowId)).rows.attempts).toBe(2);
		expect(await d1Rows(shownId)).toMatchObject({ user: 1 });
		expect(now.cookies.size).toBeGreaterThan(0);
	});

	it("is idempotent: a retry after a lost response gets the outcome from its receipt", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		await addProgress(guest);
		// The browser that never saw the response still sends the old cookies, and the same request.
		const stale = new Client();
		for (const [k, v] of guest.cookies) stale.cookies.set(k, v);
		const requestId = crypto.randomUUID();

		await deleteViaApi(guest, id, requestId);
		const retry = await stale.post<DeleteAccountResponse>("/api/account/delete", deleteBody(id, requestId));
		expect(retry.status).toBe(200);
		expect(retry.body).toEqual({ ok: true, progressErased: true });
		// The retry clears the stale cookies too, so the browser starts afresh as a new guest.
		expect(stale.cookies.size).toBe(0);
		expect(await d1Rows(id)).toEqual({ user: 0, session: 0, account: 0, queued: 0 });
		await expectProgressErased(id);

		// A request this server never saw (another request ID) and no session: 401.
		expect((await stale.post("/api/account/delete", deleteBody(id))).status).toBe(401);

		// A receipt never answers for a browser now signed in as someone else (or even if a live
		// session somehow matches userId): always 409 when user is non-null.
		const next = await signInGuest();
		const replay = await next.post("/api/account/delete", deleteBody(id, requestId));
		expect(replay.status).toBe(409);
		expect(replay.body).toEqual({ error: "account_changed" });
		const nextId = (await next.me()).id;
		const sameUserReplay = await next.post("/api/account/delete", deleteBody(nextId, requestId));
		expect(sameUserReplay.status).toBe(409);
		expect(sameUserReplay.body).toEqual({ error: "account_changed" });
		expect((await next.get("/api/me")).body.user).not.toBeNull();

		// The deletion itself can run again: nothing left in D1, the object already erased.
		expect(await deleteAccount(env.DB, ns, id, crypto.randomUUID())).toEqual({ usersDeleted: 0, progressErased: true });
		expect(await d1Rows(id)).toEqual({ user: 0, session: 0, account: 0, queued: 0 });
	});

	it("tells an app whose request got no answer whether its deletion went through, by request ID only", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		const requestId = crypto.randomUUID();
		const stranger = new Client();
		const none = await stranger.get(`/api/account/deletion?requestId=${requestId}`);
		expect(none.status).toBe(404);
		expect(none.body).toEqual({ error: "no_such_deletion" });
		expect((await stranger.get("/api/no-such-route")).body).toEqual({ error: "not_found" });
		await deleteViaApi(guest, id, requestId);
		const res = await stranger.get<DeleteAccountResponse>(`/api/account/deletion?requestId=${requestId}`);
		expect(res.status).toBe(200);
		expect(res.body).toEqual({ ok: true, progressErased: true });
		expect(res.headers.get("cache-control")).toBe("private, no-store");
		expect((await stranger.get("/api/account/deletion?requestId=short")).status).toBe(400);
	});

	it("the deletion status expires the deleted account's stale cookies, never another account's live session", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		const requestId = crypto.randomUUID();
		// The browser that never saw the answer still holds the deleted account's cookies.
		const stale = new Client();
		for (const [k, v] of guest.cookies) stale.cookies.set(k, v);
		await deleteViaApi(guest, id, requestId);
		expect((await stale.get(`/api/account/deletion?requestId=${requestId}`)).status).toBe(200);
		expect(stale.cookies.size).toBe(0);

		// A browser signed in to another account since then (another tab) keeps that sign-in.
		const successor = await signInGuest();
		const successorId = (await successor.me()).id;
		const cookies = new Map(successor.cookies);
		expect((await successor.get(`/api/account/deletion?requestId=${requestId}`)).status).toBe(200);
		expect(successor.cookies).toEqual(cookies);
		expect((await successor.me()).id).toBe(successorId);
	});

	it("a write admitted before the deletion cannot bring the data back (tombstone)", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		await addProgress(guest);
		await deleteViaApi(guest, id);

		// What a request that passed its session check just before the deletion would do next.
		const stub = userProgress(id);
		expect(await rejection(stub.saveProfile(id, { ...validProfile, unlocked: {}, placementPct: null, updatedAt: Date.now() }))).toBe("user_deleted");
		expect(await rejection(stub.getSummary(id))).toBe("user_deleted");
		expect(await rejection(stub.addReport({ id: "r1", questionId: "ana-003", reason: "typo", note: null, createdAt: Date.now() }))).toBe("user_deleted");
		expect(await rejection(stub.erase())).toBe("user_deleted");
		expect(await rejection(stub.exportForLearner())).toBe("user_deleted");
		// Moving a deleted guest's data somewhere finds nothing to move.
		expect(await stub.exportData()).toEqual({ version: 1, profile: null, attempts: [], reports: [] });
		await expectProgressErased(id);
		// Erasing again is harmless.
		await stub.eraseDeleted();
		await expectProgressErased(id);
	});

	it("retires a linked guest before erasing their object and retries the erase if it fails", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		const target = await signInGuest();
		const targetId = (await target.me()).id;
		await addProgress(guest);
		const erase = vi.spyOn((await import("../src/progress-do")).UserProgress.prototype, "eraseDeleted");
		erase.mockRejectedValueOnce(new Error("unavailable"));
		try {
			expect(await moveProgress(env.DB, ns, id, targetId)).toEqual({ attemptsAdded: 2 });
		} finally {
			erase.mockRestore();
		}
		expect(await d1Rows(id)).toEqual({ user: 0, session: 0, account: 0, queued: 1 });
		expect((await target.progress()).totals.attempts).toBe(2);
		await finishPurges(env.DB, ns);
		expect(await d1Rows(id)).toMatchObject({ queued: 0 });
		await expectProgressErased(id);
	});

	it("is crash-safe: if the progress object cannot be erased now, the daily job erases it", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		await addProgress(guest);
		const failing: DurableObjectNamespace<UserProgress> = {
			...ns,
			getByName: (name: string) =>
				name === id ? ({ eraseDeleted: () => Promise.reject(new Error("unavailable")) } as never) : ns.getByName(name),
		} as never;

		// D1 is deleted in one transaction with the queue row; the erase (and its one retry) fails.
		const requestId = crypto.randomUUID();
		expect(await deleteAccount(env.DB, failing, id, requestId)).toEqual({ usersDeleted: 1, progressErased: false });
		expect(await d1Rows(id)).toEqual({ user: 0, session: 0, account: 0, queued: 1 });
		expect(await receipts(requestId)).toEqual([{ request_id: requestId, progress_erased: 0 }]);
		expect((await progressStorage(id)).rows.attempts).toBe(2);

		// The hourly purge-queue Cron Trigger finishes it (and runs nothing else), logging counts only.
		const log = vi.spyOn(console, "log");
		const worker = exports.default as unknown as { scheduled(o: { cron: string; scheduledTime: number }): Promise<unknown> };
		await worker.scheduled({ cron: "47 * * * *", scheduledTime: Date.now() });
		expect(await d1Rows(id)).toEqual({ user: 0, session: 0, account: 0, queued: 0 });
		await expectProgressErased(id);
		const lines = log.mock.calls.map((c) => String(c[0]));
		expect(lines.map((l) => JSON.parse(l)).find((l) => l.event === "purge_queue")).toEqual({
			event: "purge_queue",
			erased: 1,
			eraseFailed: 0,
			skipped: 0,
		});
		expect(lines.map((l) => JSON.parse(l)).find((l) => l.event === "guest_cleanup")).toBeUndefined();
		for (const l of lines) expect(l).not.toContain(id);
	});

	it("the API answers 200 even when the erase is left to the purge queue, and says so", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		await addProgress(guest);
		// The erase fails inside the Worker: the object's eraseDeleted() rejects.
		const erase = vi.spyOn((await import("../src/progress-do")).UserProgress.prototype, "eraseDeleted");
		erase.mockRejectedValue(new Error("unavailable"));
		const requestId = crypto.randomUUID();
		const res = await guest.post<DeleteAccountResponse>("/api/account/delete", deleteBody(id, requestId));
		erase.mockRestore();
		expect(res.status).toBe(200);
		expect(res.body).toEqual({ ok: true, progressErased: false });
		expect(await d1Rows(id)).toMatchObject({ user: 0, session: 0, queued: 1 });
		// A retry of that request says the same: it cannot claim the erase happened.
		const retry = await new Client().post<DeleteAccountResponse>("/api/account/delete", deleteBody(id, requestId));
		expect(retry.body).toEqual({ ok: true, progressErased: false });

		expect(await finishPurges(env.DB, ns)).toEqual({ erased: 1, eraseFailed: 0, skipped: 0 });
		expect(await d1Rows(id)).toMatchObject({ queued: 0 });
		await expectProgressErased(id);
	});

	it("enqueues failed SLIP_R2 deletions into r2_purge and drains them in finishPurges", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		const slipKey = `slips/test-${crypto.randomUUID()}.jpg`;
		await env.DB.prepare(
			`INSERT INTO pp_order (id, user_id, plan, amount_thb, created_at, qr_expires_at, status, slip_key)
			 VALUES (?, ?, 'month', 45, ?, ?, 'review', ?)`,
		).bind(`pp_${crypto.randomUUID()}`, id, Date.now(), Date.now() + 60_000, slipKey).run();

		const failingR2 = { delete: vi.fn().mockRejectedValue(new Error("r2_down")) } as unknown as R2Bucket;
		await deleteAccount(env.DB, ns, id, crypto.randomUUID(), Date.now(), failingR2);
		expect(failingR2.delete).toHaveBeenCalledWith([slipKey]);

		const queued = await env.DB.prepare("SELECT key FROM r2_purge WHERE key = ?").bind(slipKey).first<{ key: string }>();
		expect(queued?.key).toBe(slipKey);

		// Calling finishPurges without slipR2 gracefully skips r2_purge.
		await finishPurges(env.DB, ns);
		expect(await env.DB.prepare("SELECT key FROM r2_purge WHERE key = ?").bind(slipKey).first()).not.toBeNull();

		// Calling finishPurges with working slipR2 deletes and unqueues the key.
		const okR2 = { delete: vi.fn().mockResolvedValue(undefined) } as unknown as R2Bucket;
		await finishPurges(env.DB, ns, { slipR2: okR2 });
		expect(okR2.delete).toHaveBeenCalledWith([slipKey]);
		expect(await env.DB.prepare("SELECT key FROM r2_purge WHERE key = ?").bind(slipKey).first()).toBeNull();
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

			await deleteViaApi(leaving, leavingId);
			const left = await env.DB.prepare("SELECT user_id FROM ranking_entry_test").all<{ user_id: string }>();
			expect(left.results.map((r) => r.user_id)).toEqual([stayingId]);
		} finally {
			tables.pop();
			await env.DB.prepare("DROP TABLE ranking_entry_test").run();
		}
	});
});

describe("the purge queue", () => {
	/** Queue rows for users already gone from D1 (as after a deletion whose erase failed). */
	async function queue(ids: string[], at: number) {
		await env.DB.batch(ids.map((id, i) => env.DB.prepare("INSERT INTO guest_purge (user_id, queued_at) VALUES (?, ?)").bind(id, at + i)));
	}

	it("drains more than one batch, and failing objects do not hold up the rows behind them", async () => {
		const ids = Array.from({ length: 5 }, (_, i) => `purge-test-${crypto.randomUUID()}-${i}`);
		await queue(ids, Date.now() - 10_000);
		// The two oldest keep failing.
		const failingIds = new Set(ids.slice(0, 2));
		const failing: DurableObjectNamespace<UserProgress> = {
			...ns,
			getByName: (name: string) =>
				failingIds.has(name) ? ({ eraseDeleted: () => Promise.reject(new Error("unavailable")) } as never) : ns.getByName(name),
		} as never;

		const result = await finishPurges(env.DB, failing, { batchSize: 2, maxBatches: 3 });
		expect(result).toEqual({ erased: 3, eraseFailed: 2, skipped: 0 });
		const left = (await env.DB.prepare("SELECT user_id FROM guest_purge").all<{ user_id: string }>()).results.map((r) => r.user_id);
		expect(left.sort()).toEqual([...failingIds].sort());
		for (const id of ids.slice(2)) await expectProgressErased(id);

		// The next run retries them.
		expect(await finishPurges(env.DB, ns)).toEqual({ erased: 2, eraseFailed: 0, skipped: 0 });
		expect((await env.DB.prepare("SELECT count(*) AS n FROM guest_purge").first<{ n: number }>())!.n).toBe(0);
	});

	it("moves failing rows to the back, so the next runs reach the rows behind them", async () => {
		const ids = Array.from({ length: 3 }, (_, i) => `purge-back-${crypto.randomUUID()}-${i}`);
		await queue(ids, 1_000 + Math.floor(Math.random() * 1000)); // older than any other test's rows
		const failingIds = new Set(ids.slice(0, 2));
		const failing: DurableObjectNamespace<UserProgress> = {
			...ns,
			getByName: (name: string) =>
				failingIds.has(name) ? ({ eraseDeleted: () => Promise.reject(new Error("unavailable")) } as never) : ns.getByName(name),
		} as never;
		// Each run has room for two rows only; the two oldest keep failing.
		expect(await finishPurges(env.DB, failing, { batchSize: 2, maxBatches: 1 })).toMatchObject({ erased: 0, eraseFailed: 2 });
		// The next run starts with the third row, now the oldest.
		expect((await finishPurges(env.DB, failing, { batchSize: 2, maxBatches: 1 })).erased).toBeGreaterThanOrEqual(1);
		await expectProgressErased(ids[2]!);
		const left = (await env.DB.prepare("SELECT user_id FROM guest_purge").all<{ user_id: string }>()).results.map((r) => r.user_id);
		expect(left.filter((id) => failingIds.has(id)).sort()).toEqual([...failingIds].sort());
		await finishPurges(env.DB, ns);
	});

	it("a daily run still cleans up guests when the purge pass fails, and the run is reported as failed", async () => {
		// Only the receipt pruning fails (as if that table were unavailable).
		const db = new Proxy(env.DB, {
			get(target, prop) {
				if (prop === "prepare") {
					return (sql: string) => {
						if (/^DELETE FROM account_deletion/i.test(sql.trim())) throw new Error("receipts unavailable");
						return target.prepare(sql);
					};
				}
				const value = Reflect.get(target, prop);
				return typeof value === "function" ? value.bind(target) : value;
			},
		});
		const log = vi.spyOn(console, "log");
		const ctx = createExecutionContext();
		Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
		const run = worker.scheduled!(
			createScheduledController({ cron: "17 20 * * *", scheduledTime: Date.now() }),
			{ ...(env as unknown as Parameters<NonNullable<typeof worker.scheduled>>[1]), DB: db },
			ctx,
		);
		await expect(run).rejects.toThrow("receipts unavailable");
		await waitOnExecutionContext(ctx);
		const events = log.mock.calls.map((c) => JSON.parse(String(c[0])) as { event: string });
		expect(events.find((e) => e.event === "guest_cleanup")).toMatchObject({ event: "guest_cleanup", inactiveDays: 90 });
	});

	it("trusts a receipt only when it covers the ครูผู้ช่วย object too", async () => {
		// A receipt from a Worker before ครูผู้ช่วย (after a rollback) marks only the ก.พ. object erased.
		await env.DB.prepare("INSERT INTO account_deletion (request_id, progress_erased, created_at) VALUES (?, 1, ?)").bind("legacy-receipt-001", Date.now()).run();
		expect(await deletionReceipt(env.DB, "legacy-receipt-001")).toEqual({ progressErased: false });
		await env.DB.prepare("UPDATE account_deletion SET kru_erased = 1 WHERE request_id = ?").bind("legacy-receipt-001").run();
		expect(await deletionReceipt(env.DB, "legacy-receipt-001")).toEqual({ progressErased: true });
	});

	it("drops deletion receipts after 7 days", async () => {
		const now = Date.now();
		await env.DB.batch([
			env.DB.prepare("INSERT INTO account_deletion (request_id, progress_erased, created_at) VALUES (?, 1, ?)").bind("old-receipt-0000001", now - 8 * 86_400_000),
			env.DB.prepare("INSERT INTO account_deletion (request_id, progress_erased, created_at) VALUES (?, 1, ?)").bind("new-receipt-0000001", now - 86_400_000),
		]);
		await finishPurges(env.DB, ns, { now });
		expect((await receipts("old-receipt-0000001", "new-receipt-0000001")).map((r) => r.request_id)).toEqual(["new-receipt-0000001"]);
	});
});

describe("download my data", () => {
	/** Every explanation in the source packs: none may appear in an export. */
	const explanations = [...practicePacks, mock1Pack].flatMap((p) => p.questions.map((q) => q.explanation)).filter((e) => e.length > 20);

	it("a guest: profile, stats, attempts with their answers, and reports, as a JSON download", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		await addProgress(guest);

		const res = await guest.get<DataExport>(exportPath(id));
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
		// A lesson's answers carry the learner's choices and its total, not per-question results
		// (those come one by one from /api/check); a mock's carry the results its review showed.
		const wrong = question("ana-003");
		expect(lesson.answers.find((a) => a.questionId === "ana-003")).toEqual({
			questionId: "ana-003",
			choice: (wrong.answerIndex + 1) % wrong.choices.length,
			correct: null,
			timeMs: 5000,
		});
		expect(lesson.answers.every((a) => a.correct === null)).toBe(true);
		expect(lesson.correct).toBe(lesson.answers.length - 1);
		const mock = data.attempts[1]!;
		expect(mock.answers.length).toBeGreaterThan(0);
		expect(mock.answers.every((a) => a.correct === true)).toBe(true);
		for (const a of data.attempts.flatMap((x) => x.answers)) expect(Object.keys(a).sort()).toEqual(["choice", "correct", "questionId", "timeMs"]);

		expect(data.reports).toEqual([{ id: expect.any(String), questionId: "ana-003", reason: "unclear", note: "ตัวเลือกกำกวม", createdAt: expect.any(String) }]);

		// The AI tutor's gate: the submitted mock's review showed every one of its answers; the lesson
		// was never checked through /api/check, so none of its questions.
		expect(data.revealed.map((r) => r.questionId).sort()).toEqual(mock1Pack.questions.map((q) => q.id).sort());
		for (const r of data.revealed) expect(Object.keys(r).sort()).toEqual(["questionId", "revealedAt"]);
		// Revealed when the mock was submitted (just now), not when the set says it finished.
		for (const r of data.revealed) expect(new Date(r.revealedAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
	});

	it("carries no answer key and no token or secret", async () => {
		const guest = await signInGuest();
		await addProgress(guest);
		const res = await guest.get(exportPath((await guest.me()).id));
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
		const data = (await client.get<DataExport>(exportPath(id))).body;
		expect(data.account).toMatchObject({ id, isGuest: false, email: "account-export@example.com", name: "Account export" });
		expect(data.account.signInMethods).toEqual([{ provider: "google", accountId: "3000export", createdAt: expect.any(String) }]);
		expect(data.attempts).toEqual([]);
		expect(data.reports).toEqual([]);
		expect(data.revealed).toEqual([]);
	});

	it("needs a session, and is rate-limited per user: 3 a minute, then 429 with Retry-After", async () => {
		expect((await new Client().get(exportPath("someone"))).status).toBe(401);
		await inOneRateLimitWindow(60, async () => {
			const guest = await signInGuest();
			const id = (await guest.me()).id;
			for (let i = 0; i < 3; i++) expect((await guest.get(exportPath(id))).status).toBe(200);
			const limited = await guest.get(exportPath(id));
			expect(limited.status).toBe(429);
			expect(limited.body).toEqual({ error: "too_many_exports" });
			expect(limited.headers.get("retry-after")).toBe("60");
			// Another user is not affected.
			const other = await signInGuest();
			expect((await other.get(exportPath((await other.me()).id))).status).toBe(200);
		});
	});

	it("exports only the account the learner is looking at: no userId is 400, another account is 409", async () => {
		const shown = await signInGuest();
		const shownId = (await shown.me()).id;
		const now = await signInGuest();
		expect((await now.get("/api/account/export")).status).toBe(400);
		const res = await now.get(exportPath(shownId));
		expect(res.status).toBe(409);
		expect(res.body).toEqual({ error: "account_changed" });
	});

	it("still exports when a stored time is outside the Date range (new ones are clamped)", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		await guest.put("/api/profile", validProfile);
		const lesson = attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds), { startedAt: -1e20 });
		expect((await guest.post("/api/attempts", lesson)).status).toBe(201);
		// An older row stored before the clamp, straight into the object.
		await runInDurableObject(userProgress(id), (_i, state) => {
			state.storage.sql.exec("UPDATE attempts SET finished_at = ? WHERE id = ?", -1e20, lesson.id);
		});
		const res = await guest.get<DataExport>(exportPath(id));
		expect(res.status, JSON.stringify(res.body)).toBe(200);
		const exported = res.body.attempts.find((a) => a.id === lesson.id)!;
		expect(new Date(exported.startedAt).getTime()).toBeGreaterThan(Date.now() - 2 * 86_400_000);
		expect(exported.finishedAt).toBe(String(-1e20));
	});

	it("reads only: exporting writes nothing to the progress object", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		await guest.get(exportPath(id));
		const s = await progressStorage(id);
		expect(s.metaKeys).toEqual([]);
		expect(s.rows.attempts ?? 0).toBe(0);
	});

	it("includes deviceLogs, notices, noticePrefs, dayGrants (without team-only reason/author), signupPlan, signupSource, and username", async () => {
		const client = new Client();
		const id = await signInGoogle(client, "export-ext");
		const now = Date.now();
		await env.DB.batch([
			env.DB.prepare("INSERT INTO device_log (id, user_id, device, city, created_at) VALUES (?, ?, 'Mac · Chrome', 'Bangkok', ?)").bind(`dev-${id}`, id, now),
			env.DB.prepare("INSERT INTO notice (id, user_id, kind, title, body, created_at) VALUES (?, ?, 'trial', 'Title', 'Body', ?)").bind(`ntc-${id}`, id, now),
			env.DB.prepare("INSERT INTO notice_pref (user_id, prefs, study_on, study_min, quiet_on, quiet_from_min, quiet_to_min, updated_at) VALUES (?, '{}', 1, 1200, 1, 1320, 420, ?)").bind(id, now),
			env.DB.prepare("INSERT INTO day_grant (id, user_id, days, reason, message, author, created_at, until) VALUES (?, ?, 7, 'internal-secret-reason', 'Welcome gift', 'admin-bob', ?, ?)").bind(`gr-${id}`, id, now, now + 7 * 86_400_000),
			env.DB.prepare("INSERT INTO signup_plan (user_id, plan, created_at) VALUES (?, 'year', ?)").bind(id, now),
			env.DB.prepare("INSERT INTO signup_source (user_id, ref, utm_source, utm_medium, utm_campaign, created_at) VALUES (?, 'poster5', 'facebook', 'cpc', 'launch', ?)").bind(id, now),
			env.DB.prepare("INSERT INTO kru_username (handle, user_id, created_at) VALUES (?, ?, ?)").bind(`export_${id.slice(0, 8)}`, id, now),
			env.DB.prepare("INSERT INTO pay_email (user_id, email, updated_at) VALUES (?, 'pay@example.com', ?)").bind(id, now),
		]);
		const res = await client.get<any>(exportPath(id));
		expect(res.status).toBe(200);
		expect(res.body.account.deviceLogs.length).toBeGreaterThanOrEqual(2);
		expect(res.body.account.deviceLogs).toEqual(
			expect.arrayContaining([expect.objectContaining({ device: "Mac · Chrome", city: "Bangkok" })]),
		);
		expect(res.body.account.notices).toHaveLength(1);
		expect(res.body.account.noticePrefs).toMatchObject({ studyOn: true, studyMin: 1200, quietOn: true, quietFromMin: 1320, quietToMin: 420 });
		expect(res.body.account.dayGrants).toEqual([
			expect.objectContaining({ id: `gr-${id}`, days: 7, message: "Welcome gift" }),
		]);
		expect(JSON.stringify(res.body)).not.toContain("internal-secret-reason");
		expect(JSON.stringify(res.body)).not.toContain("admin-bob");
		expect(res.body.account.paymentEmail).toBe("pay@example.com");
		expect(res.body.account.signupPlan).toMatchObject({ plan: "year", freeAt: null });
		expect(res.body.account.signupSource).toMatchObject({ ref: "poster5", utmSource: "facebook", utmMedium: "cpc", utmCampaign: "launch" });
		expect(res.body.account.username).toBe(`export_${id.slice(0, 8)}`);
	});
});
