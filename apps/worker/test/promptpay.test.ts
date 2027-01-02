import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import worker from "../src/index";
import { hashTransRef, promptpayPayload, slipVerifier } from "../src/promptpay";
import { deleteAccount } from "../src/user-deletion";
import { Client, ORIGIN } from "./helpers";

type WorkerEnv = Parameters<typeof worker.fetch>[1];
type IncomingRequest = Parameters<typeof worker.fetch>[0];

const realRead = slipVerifier.read;
let nextSlip: Awaited<ReturnType<typeof slipVerifier.read>>;

function makeMemoryR2() {
	const store = new Map<string, { body: Uint8Array; contentType?: string }>();
	const bucket = {
		async put(key: string, value: ArrayBuffer | Uint8Array | string, opts?: { httpMetadata?: { contentType?: string } }) {
			const bytes =
				typeof value === "string"
					? new TextEncoder().encode(value)
					: value instanceof Uint8Array
						? value
						: new Uint8Array(value);
			store.set(key, { body: bytes.slice(), contentType: opts?.httpMetadata?.contentType });
			return {} as R2Object;
		},
		async get(key: string) {
			const item = store.get(key);
			if (!item) return null;
			return {
				body: new ReadableStream({
					start(controller) {
						controller.enqueue(item.body);
						controller.close();
					},
				}),
				httpMetadata: item.contentType ? { contentType: item.contentType } : {},
				async arrayBuffer() {
					return item.body.slice().buffer;
				},
			} as unknown as R2ObjectBody;
		},
		async delete(key: string | string[]) {
			for (const k of Array.isArray(key) ? key : [key]) store.delete(k);
		},
	} as unknown as R2Bucket;
	return { bucket, store };
}

const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const JPEG_BYTES_2 = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x47]);
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const WEBP_BYTES = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
const VALID_NAME = ["Formula L"];

async function callWorker(
	method: string,
	path: string,
	opts: {
		body?: unknown;
		raw?: string | Uint8Array | ArrayBuffer;
		headers?: Record<string, string>;
		cookie?: string;
		envOverrides?: Partial<WorkerEnv>;
		origin?: string | null;
	} = {},
) {
	const ctx = createExecutionContext();
	Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
	const headers = new Headers(opts.headers);
	if (opts.cookie) headers.set("cookie", opts.cookie);
	if (opts.body !== undefined && !headers.has("content-type")) headers.set("content-type", "application/json");
	if (opts.origin !== null && method !== "GET" && method !== "HEAD" && opts.origin !== undefined) {
		headers.set("origin", opts.origin);
	}
	const reqBody = (opts.raw !== undefined ? opts.raw : opts.body !== undefined ? JSON.stringify(opts.body) : undefined) as BodyInit | undefined;
	const res = await worker.fetch(
		new Request(`${ORIGIN}${path}`, { method, headers, body: reqBody }) as IncomingRequest,
		{ ...(env as unknown as WorkerEnv), ...opts.envOverrides },
		ctx,
	);
	await waitOnExecutionContext(ctx);
	return res;
}

const cookieHeader = (client: Client) => [...client.cookies].map(([k, v]) => `${k}=${v}`).join("; ");

beforeEach(async () => {
	await env.DB.prepare("DELETE FROM used_slip").run();
	await env.DB.prepare("DELETE FROM pp_order").run();
	await env.DB.prepare("DELETE FROM pass").run();
	await env.DB.prepare("DELETE FROM pass_sale").run();
	slipVerifier.read = async () => nextSlip;
});
afterEach(() => {
	slipVerifier.read = realRead;
});

async function member(tag: string) {
	const client = new Client();
	const email = `pp-${tag}-${crypto.randomUUID().slice(0, 8)}@example.com`;
	const res = await client.post("/api/auth/sign-up/email", { email, password: "honey-pass-123", name: `PP ${tag}` });
	expect(res.status, JSON.stringify(res.body)).toBe(200);
	const id = (await client.me()).id;
	await env.DB.prepare("INSERT INTO kru_username (handle, user_id, created_at) VALUES (?, ?, ?)").bind(`pp_${crypto.randomUUID().slice(0, 12)}`, id, Date.now()).run();
	return { client, id, email };
}

async function memberNoUsername() {
	const client = new Client();
	const res = await client.post("/api/auth/sign-up/email", { email: `pp-nou-${crypto.randomUUID().slice(0, 8)}@example.com`, password: "honey-pass-123", name: "PP nou" });
	expect(res.status, JSON.stringify(res.body)).toBe(200);
	return client;
}

const slip = (client: Client, id: string, bytes: Uint8Array = JPEG_BYTES) =>
	client.request("POST", `/api/billing/promptpay/${id}/slip`, undefined, { raw: bytes, headers: { "content-type": "image/jpeg" } });

const slipWithEnv = (client: Client, id: string, envOverrides: Partial<WorkerEnv>, raw: string | Uint8Array = JPEG_BYTES, contentType = "image/jpeg") =>
	callWorker("POST", `/api/billing/promptpay/${id}/slip`, {
		raw,
		cookie: cookieHeader(client),
		origin: ORIGIN,
		headers: { "content-type": contentType },
		envOverrides,
	});

describe("PromptPay payload", () => {
	it("builds a Thai QR payload with amount and a valid CRC", () => {
		const p = promptpayPayload("0812345678", 245);
		expect(p).toContain("0016A000000677010111");
		expect(p).toContain("01130066812345678");
		expect(p).toContain("5406245.00");
		expect(p).toMatch(/6304[0-9A-F]{4}$/);
	});
});

describe("PromptPay orders", () => {
	it("refuses an order from an account with no username", async () => {
		const client = await memberNoUsername();
		const res = await client.post("/api/billing/promptpay", { plan: "month" });
		expect(res.status).toBe(409);
		expect(res.body).toEqual({ error: "username_required" });
		expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM pp_order").first<{ n: number }>())!.n).toBe(0);
	});

	it("creates an order with a QR, then a matching slip grants the pass and records hashed used_slip", async () => {
		const { client, id } = await member("ok");
		const status = await client.get("/api/billing/status");
		expect(status.body).toMatchObject({ card: true, promptpay: true });
		const order = await client.post("/api/billing/promptpay", { plan: "year" });
		expect(order.status).toBe(200);
		expect(order.body.qrSvg).toContain("<svg");
		expect(order.body).toMatchObject({ plan: "year", status: "open" });
		nextSlip = { ok: true, slip: { transRef: "T1", amount: order.body.amount, paidAt: Date.now(), receiver: ["xxx-xxx-5678"], receiverNames: VALID_NAME } };
		const res = await slip(client, order.body.id);
		expect(res.status).toBe(200);
		expect(res.body.status).toBe("paid");
		expect(res.body.passUntil).toBeGreaterThan(Date.now() + 364 * 86_400_000);
		const rows = await env.DB.prepare("SELECT plan, method FROM pass WHERE user_id = ?").bind(id).all();
		expect(rows.results).toEqual([{ plan: "year", method: "promptpay" }]);
		// Hash (not plaintext) stored in used_slip and pp_order.slip_ref_hash.
		const expectedHash = await hashTransRef("T1");
		const usedRow = await env.DB.prepare("SELECT trans_ref_hash FROM used_slip WHERE trans_ref_hash = ?").bind(expectedHash).first();
		expect(usedRow).not.toBeNull();
		const orderRow = await env.DB.prepare("SELECT slip_ref_hash FROM pp_order WHERE id = ?").bind(order.body.id).first<{ slip_ref_hash: string | null }>();
		expect(orderRow?.slip_ref_hash).toBe(expectedHash);
		expect(await env.DB.prepare("SELECT trans_ref_hash FROM used_slip WHERE trans_ref_hash = ?").bind("T1").first()).toBeNull();

		const history = await client.get("/api/billing/history");
		expect(history.body.rows).toHaveLength(1);
		expect(history.body.rows[0]).toMatchObject({ plan: "year", method: "promptpay", refunded: false });
		expect(history.body.rows[0].receiptNo).toMatch(/^BR-25\d\d-\d{6}$/);
		// Sending the same slip for a second order is refused.
		const again = await client.post("/api/billing/promptpay", { plan: "year" });
		const dup = await slip(client, again.body.id);
		expect(dup.body).toMatchObject({ status: "rejected", reason: "duplicate" });
	});

	it("blocks slip replay after the first account is deleted", async () => {
		const first = await member("del1");
		const order1 = await first.client.post("/api/billing/promptpay", { plan: "year" });
		nextSlip = { ok: true, slip: { transRef: "T-REPLAY-1", amount: order1.body.amount, paidAt: Date.now(), receiver: ["xxx-xxx-5678"], receiverNames: VALID_NAME } };
		const paid = await slip(first.client, order1.body.id);
		expect(paid.body.status).toBe("paid");

		const del = await first.client.post("/api/account/delete", {
			confirm: "ลบ",
			userId: first.id,
			requestId: crypto.randomUUID(),
		});
		expect(del.status).toBe(200);
		expect(await env.DB.prepare("SELECT id FROM pp_order WHERE user_id = ?").bind(first.id).first()).toBeNull();
		expect(await env.DB.prepare("SELECT trans_ref_hash FROM used_slip WHERE trans_ref_hash = ?").bind(await hashTransRef("T-REPLAY-1")).first()).not.toBeNull();

		const second = await member("del2");
		const order2 = await second.client.post("/api/billing/promptpay", { plan: "year" });
		nextSlip = { ok: true, slip: { transRef: "T-REPLAY-1", amount: order2.body.amount, paidAt: Date.now(), receiver: ["xxx-xxx-5678"], receiverNames: VALID_NAME } };
		const replay = await slip(second.client, order2.body.id);
		expect(replay.body).toMatchObject({ status: "rejected", reason: "duplicate" });
		expect((await env.DB.prepare("SELECT id FROM pass WHERE user_id = ?").bind(second.id).all()).results).toHaveLength(0);
	});

	it("never lets a duplicate-catch error overwrite a concurrently paid order", async () => {
		const { client } = await member("race");
		const order = await client.post("/api/billing/promptpay", { plan: "month" });
		nextSlip = { ok: true, slip: { transRef: "T-RACE", amount: order.body.amount, paidAt: Date.now(), receiver: ["xxx-xxx-5678"], receiverNames: VALID_NAME } };

		// Wrap DB so the atomic paid batch simulates another worker marking the order paid and throwing UNIQUE.
		const realDb = env.DB;
		let injected = false;
		const wrappedDb = {
			exec: (query: string) => realDb.exec(query),
			dump: () => realDb.dump(),
			withSession: (constraintOrBookmark?: string) => realDb.withSession(constraintOrBookmark),
			batch: async (stmts: D1PreparedStatement[]) => {
				if (!injected && stmts.length === 4) {
					injected = true;
					await realDb
						.prepare("UPDATE pp_order SET status = 'paid', reason = NULL, trans_ref = 'T-RACE', slip_key = NULL WHERE id = ?")
						.bind(order.body.id)
						.run();
					throw new Error("UNIQUE constraint failed: pp_order.trans_ref");
				}
				return realDb.batch(stmts);
			},
			prepare: (sql: string) => realDb.prepare(sql),
		} as unknown as D1Database;

		const res = await slipWithEnv(client, order.body.id, { DB: wrappedDb });
		expect(injected).toBe(true);
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ status: "paid" });
		const row = await env.DB.prepare("SELECT status, reason FROM pp_order WHERE id = ?").bind(order.body.id).first<{ status: string; reason: string | null }>();
		expect(row).toEqual({ status: "paid", reason: null });
	});

	it("rolls back used_slip and paid status if granting pass fails inside the atomic batch", async () => {
		const { client, id } = await member("rollback");
		const order = await client.post("/api/billing/promptpay", { plan: "month" });
		nextSlip = { ok: true, slip: { transRef: "T-ROLLBACK", amount: order.body.amount, paidAt: Date.now(), receiver: ["xxx-xxx-5678"], receiverNames: VALID_NAME } };

		const realDb = env.DB;
		const wrappedDb = {
			exec: (query: string) => realDb.exec(query),
			dump: () => realDb.dump(),
			withSession: (constraintOrBookmark?: string) => realDb.withSession(constraintOrBookmark),
			batch: async (stmts: D1PreparedStatement[]) => {
				if (stmts.length === 4) {
					// Simulate SQL constraint failure on the pass insert at statement 4 so SQLite rolls back the whole batch.
					await realDb.batch([...stmts.slice(0, 3), realDb.prepare("INSERT INTO used_slip (trans_ref_hash, created_at) VALUES (NULL, 0)")]);
				}
				return realDb.batch(stmts);
			},
			prepare: (sql: string) => realDb.prepare(sql),
		} as unknown as D1Database;

		const res = await slipWithEnv(client, order.body.id, { DB: wrappedDb });
		expect(res.status).toBe(500);
		const refHash = await hashTransRef("T-ROLLBACK");
		expect(await env.DB.prepare("SELECT 1 FROM used_slip WHERE trans_ref_hash = ?").bind(refHash).first()).toBeNull();
		expect(await env.DB.prepare("SELECT status FROM pp_order WHERE id = ?").bind(order.body.id).first("status")).toBe("open");
		expect((await env.DB.prepare("SELECT id FROM pass WHERE user_id = ?").bind(id).all()).results).toHaveLength(0);
	});

	it("manages SLIP_R2 retention: deletes on auto-paid, re-upload, and account deletion", async () => {
		const r2 = makeMemoryR2();
		const { client, id } = await member("r2");

		// 1. Auto-paid deletes slip immediately and clears slip_key.
		const paidOrder = await client.post("/api/billing/promptpay", { plan: "month" });
		nextSlip = { ok: true, slip: { transRef: "T-R2-PAID", amount: paidOrder.body.amount, paidAt: Date.now(), receiver: ["xxx-xxx-5678"], receiverNames: VALID_NAME } };
		const paidRes = await slipWithEnv(client, paidOrder.body.id, { SLIP_R2: r2.bucket }, JPEG_BYTES);
		expect(((await paidRes.json()) as { status: string }).status).toBe("paid");
		expect(r2.store.size).toBe(0);
		const paidRow = await env.DB.prepare("SELECT slip_key FROM pp_order WHERE id = ?").bind(paidOrder.body.id).first<{ slip_key: string | null }>();
		expect(paidRow?.slip_key).toBeNull();

		// 2. Rejected slip stays in R2; re-upload deletes previous key and keeps only the latest.
		const rejOrder = await client.post("/api/billing/promptpay", { plan: "month" });
		nextSlip = { ok: true, slip: { transRef: "T-R2-1", amount: 1, paidAt: Date.now(), receiver: ["xxx-xxx-5678"], receiverNames: VALID_NAME } };
		await slipWithEnv(client, rejOrder.body.id, { SLIP_R2: r2.bucket }, JPEG_BYTES);
		expect(r2.store.size).toBe(1);
		const firstKey = [...r2.store.keys()][0]!;

		nextSlip = { ok: true, slip: { transRef: "T-R2-2", amount: 2, paidAt: Date.now(), receiver: ["xxx-xxx-5678"], receiverNames: VALID_NAME } };
		await slipWithEnv(client, rejOrder.body.id, { SLIP_R2: r2.bucket }, JPEG_BYTES_2);
		expect(r2.store.size).toBe(1);
		expect(r2.store.has(firstKey)).toBe(false);
		const secondKey = [...r2.store.keys()][0]!;
		expect([...r2.store.get(secondKey)!.body]).toEqual([...JPEG_BYTES_2]);

		// 3. Account deletion removes remaining SLIP_R2 object while keeping used_slip hash.
		const ns = exports.UserProgress as unknown as DurableObjectNamespace<import("../src/progress-do").UserProgress>;
		await deleteAccount(env.DB, ns, id, crypto.randomUUID(), Date.now(), r2.bucket);
		expect(r2.store.size).toBe(0);
		expect(await env.DB.prepare("SELECT trans_ref_hash FROM used_slip WHERE trans_ref_hash = ?").bind(await hashTransRef("T-R2-PAID")).first()).not.toBeNull();
	});

	it("reports promptpay: false in /api/billing/status when PROMPTPAY_ID is invalid", async () => {
		const res = await callWorker("GET", "/api/billing/status", { envOverrides: { PROMPTPAY_ID: "not-a-valid-id" } });
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ promptpay: false });
	});

	it("deletes newly uploaded SLIP_R2 object when the DB UPDATE throws a non-UNIQUE error", async () => {
		const r2 = makeMemoryR2();
		const { client } = await member("db-err");
		const order = await client.post("/api/billing/promptpay", { plan: "month" });
		nextSlip = { ok: false, reason: "unavailable" };

		const realDb = env.DB;
		const wrappedDb = {
			batch: (stmts: D1PreparedStatement[]) => realDb.batch(stmts),
			exec: (query: string) => realDb.exec(query),
			dump: () => realDb.dump(),
			withSession: (constraintOrBookmark?: string) => realDb.withSession(constraintOrBookmark),
			prepare: (sql: string) => {
				const stmt = realDb.prepare(sql);
				if (sql.includes("UPDATE pp_order SET status = ?, reason = ?")) {
					return {
						bind: () => ({
							run: async () => {
								throw new Error("D1_ERROR: disk full");
							},
						}),
					} as unknown as D1PreparedStatement;
				}
				return stmt;
			},
		} as unknown as D1Database;

		const res = await slipWithEnv(client, order.body.id, { DB: wrappedDb, SLIP_R2: r2.bucket }, JPEG_BYTES);
		expect(res.status).toBe(500);
		expect(r2.store.size).toBe(0);
	});

	it("rejects wrong amount, wrong receiver ID/name, fails closed to review without receiver name, and persists slip_ref_hash on amount rejection", async () => {
		const { client } = await member("ng");
		const order = await client.post("/api/billing/promptpay", { plan: "month" });
		// Empty open order cannot be pushed into the review queue.
		const emptyReview = await client.post(`/api/billing/promptpay/${order.body.id}/review`, {});
		expect(emptyReview.status).toBe(400);
		expect(emptyReview.body).toEqual({ error: "slip_required" });

		nextSlip = { ok: true, slip: { transRef: "T2", amount: 4.5, paidAt: Date.now(), receiver: ["xxx-xxx-5678"], receiverNames: VALID_NAME } };
		expect((await slip(client, order.body.id)).body).toMatchObject({ status: "rejected", reason: "amount", slipAmount: 4.5 });
		// Even amount-rejected orders persist slip_ref_hash for replay protection in admin resolve.
		expect(await env.DB.prepare("SELECT slip_ref_hash FROM pp_order WHERE id = ?").bind(order.body.id).first("slip_ref_hash")).toBe(await hashTransRef("T2"));

		nextSlip = { ok: true, slip: { transRef: "T3", amount: order.body.amount, paidAt: Date.now(), receiver: ["xxx-xxx-9999"], receiverNames: VALID_NAME } };
		expect((await slip(client, order.body.id)).body).toMatchObject({ status: "rejected", reason: "receiver" });
		nextSlip = { ok: true, slip: { transRef: "T3N", amount: order.body.amount, paidAt: Date.now(), receiver: ["xxx-xxx-5678"], receiverNames: ["Someone Else Co"] } };
		expect((await slip(client, order.body.id)).body).toMatchObject({ status: "rejected", reason: "receiver" });
		nextSlip = { ok: true, slip: { transRef: "T4", amount: order.body.amount, paidAt: Date.now() - 3_600_000, receiver: ["5678"], receiverNames: ["  บจก.   ฟอร์มูล่า  "] } };
		expect((await slip(client, order.body.id)).body).toMatchObject({ status: "rejected", reason: "too_old" });
		const review = await client.post(`/api/billing/promptpay/${order.body.id}/review`, {});
		expect(review.body.status).toBe("review");

		// Missing receiver name or unset PROMPTPAY_RECEIVER_NAME fails closed to review (separate user to stay within BILLING_LIMIT).
		const { client: rvClient } = await member("ng-rv");
		const order2 = await rvClient.post("/api/billing/promptpay", { plan: "month" });
		nextSlip = { ok: true, slip: { transRef: "T5", amount: order2.body.amount, paidAt: Date.now(), receiver: ["xxx-xxx-5678"], receiverNames: [] } };
		expect((await slip(rvClient, order2.body.id)).body.status).toBe("review");

		const order3 = await rvClient.post("/api/billing/promptpay", { plan: "month" });
		nextSlip = { ok: true, slip: { transRef: "T6", amount: order3.body.amount, paidAt: Date.now(), receiver: ["xxx-xxx-5678"], receiverNames: VALID_NAME } };
		expect(((await (await slipWithEnv(rvClient, order3.body.id, { PROMPTPAY_RECEIVER_NAME: undefined })).json()) as { status: string }).status).toBe("review");
	});

	it("sends the slip to the team when no slip API is set", async () => {
		const { client } = await member("rv");
		const order = await client.post("/api/billing/promptpay", { plan: "month" });
		nextSlip = { ok: false, reason: "unavailable" };
		expect((await slip(client, order.body.id)).body.status).toBe("review");
	});

	it("keeps orders private and validates image content-type and magic bytes", async () => {
		const { client } = await member("own");
		const other = await member("other");
		const order = await client.post("/api/billing/promptpay", { plan: "month" });
		expect((await other.client.get(`/api/billing/promptpay/${order.body.id}`)).status).toBe(404);
		const bad = await client.request("POST", `/api/billing/promptpay/${order.body.id}/slip`, undefined, { raw: "x", headers: { "content-type": "text/plain" } });
		expect(bad.status).toBe(415);
		const spoofed = await client.request("POST", `/api/billing/promptpay/${order.body.id}/slip`, undefined, { raw: "not-a-jpeg", headers: { "content-type": "image/jpeg" } });
		expect(spoofed.status).toBe(415);
		expect((await new Client().post("/api/billing/promptpay", { plan: "month" })).status).toBe(401);
	});
});

describe("Admin PromptPay review API", () => {
	it("enforces SETTINGS_WRITE_TOKEN (404 unset, 401 bad token)", async () => {
		expect((await callWorker("GET", "/api/admin/promptpay", { envOverrides: { SETTINGS_WRITE_TOKEN: undefined } })).status).toBe(404);
		expect((await callWorker("GET", "/api/admin/promptpay", { envOverrides: { SETTINGS_WRITE_TOKEN: "secret" } })).status).toBe(401);
		expect(
			(
				await callWorker("GET", "/api/admin/promptpay", {
					headers: { authorization: "Bearer reports-only" },
					envOverrides: { SETTINGS_WRITE_TOKEN: "secret", REPORTS_READ_TOKEN: "reports-only" },
				})
			).status,
		).toBe(401);
		expect((await callWorker("GET", "/api/admin/promptpay/pp_00000000000000000000000000000000/slip", { envOverrides: { SETTINGS_WRITE_TOKEN: undefined } })).status).toBe(404);
		expect(
			(
				await callWorker("POST", "/api/admin/promptpay/pp_00000000000000000000000000000000/decide", {
					body: { action: "approve" },
					envOverrides: { SETTINGS_WRITE_TOKEN: "secret" },
				})
			).status,
		).toBe(401);
	});

	it("lists review orders oldest first, streams slips, approves with used_slip + pass grant, and rejects with reason", async () => {
		const r2 = makeMemoryR2();
		const adminEnv = { SETTINGS_WRITE_TOKEN: "admin-tok", SLIP_R2: r2.bucket };
		const auth = { authorization: "Bearer admin-tok" };

		const u1 = await member("adm1");
		const u2 = await member("adm2");
		const u3 = await member("adm3");

		// Order 1: review with masked/empty receiver (has trans_ref + slip image in R2)
		const o1 = (await u1.client.post("/api/billing/promptpay", { plan: "year" })).body;
		nextSlip = { ok: true, slip: { transRef: "T-ADM-1", amount: o1.amount, paidAt: Date.now(), receiver: [] } };
		expect(((await (await slipWithEnv(u1.client, o1.id, { SLIP_R2: r2.bucket }, PNG_BYTES, "image/png")).json()) as { status: string }).status).toBe("review");

		// Make o1 strictly older than o2 so ordering assertion is deterministic.
		await env.DB.prepare("UPDATE pp_order SET created_at = created_at - 10000 WHERE id = ?").bind(o1.id).run();

		// Order 2: review without slip API
		const o2 = (await u2.client.post("/api/billing/promptpay", { plan: "month" })).body;
		nextSlip = { ok: false, reason: "unavailable" };
		expect(((await (await slipWithEnv(u2.client, o2.id, { SLIP_R2: r2.bucket }, JPEG_BYTES, "image/jpeg")).json()) as { status: string }).status).toBe("review");

		// Order 3: slip whose hash is already in used_slip (e.g. from a deleted account).
		const o3 = (await u3.client.post("/api/billing/promptpay", { plan: "year" })).body;
		nextSlip = { ok: true, slip: { transRef: "T-ADM-DUP", amount: o3.amount, paidAt: Date.now(), receiver: [] } };
		expect(((await (await slipWithEnv(u3.client, o3.id, { SLIP_R2: r2.bucket }, WEBP_BYTES, "image/webp")).json()) as { status: string }).status).toBe("review");
		await env.DB.prepare("INSERT INTO used_slip (trans_ref_hash, created_at) VALUES (?, ?)").bind(await hashTransRef("T-ADM-DUP"), Date.now()).run();

		// List orders: oldest first, exact shape
		const listRes = await callWorker("GET", "/api/admin/promptpay", { headers: auth, envOverrides: adminEnv });
		expect(listRes.status).toBe(200);
		const list = (await listRes.json()) as { orders: Array<Record<string, unknown>> };
		expect(list.orders.map((o) => o.id)).toEqual([o1.id, o2.id, o3.id]);
		expect(list.orders[0]).toMatchObject({
			id: o1.id,
			userId: u1.id,
			email: u1.email,
			plan: "year",
			amountThb: o1.amount,
			slipAmount: o1.amount,
			reason: null,
			hasSlip: true,
		});
		expect(typeof list.orders[0]!.createdAt).toBe("number");
		expect(typeof list.orders[0]!.checkedAt).toBe("number");

		// Stream slip with security headers
		expect((await callWorker("GET", "/api/admin/promptpay/bad-id/slip", { headers: auth, envOverrides: adminEnv })).status).toBe(404);
		expect((await callWorker("GET", `/api/admin/promptpay/${o1.id}/slip`, { headers: auth, envOverrides: { SETTINGS_WRITE_TOKEN: "admin-tok" } })).status).toBe(404);
		const imgRes = await callWorker("GET", `/api/admin/promptpay/${o1.id}/slip`, { headers: auth, envOverrides: adminEnv });
		expect(imgRes.status).toBe(200);
		expect(imgRes.headers.get("content-type")).toBe("image/png");
		expect(imgRes.headers.get("cache-control")).toBe("private, no-store");
		expect(imgRes.headers.get("x-content-type-options")).toBe("nosniff");
		expect([...new Uint8Array(await imgRes.arrayBuffer())]).toEqual([...PNG_BYTES]);

		// Approve o1: grants pass with method 'promptpay', claims used_slip, deletes R2 slip
		const approveRes = await callWorker("POST", `/api/admin/promptpay/${o1.id}/decide`, {
			headers: auth,
			body: { action: "approve" },
			envOverrides: adminEnv,
		});
		expect(approveRes.status).toBe(200);
		expect(await approveRes.json()).toEqual({ ok: true, status: "paid" });
		expect((await env.DB.prepare("SELECT plan, method FROM pass WHERE user_id = ?").bind(u1.id).all()).results).toEqual([{ plan: "year", method: "promptpay" }]);
		expect(await env.DB.prepare("SELECT trans_ref_hash FROM used_slip WHERE trans_ref_hash = ?").bind(await hashTransRef("T-ADM-1")).first()).not.toBeNull();
		expect((await callWorker("GET", `/api/admin/promptpay/${o1.id}/slip`, { headers: auth, envOverrides: adminEnv })).status).toBe(404);
		// Second decide returns 409
		expect(
			(
				await callWorker("POST", `/api/admin/promptpay/${o1.id}/decide`, {
					headers: auth,
					body: { action: "approve" },
					envOverrides: adminEnv,
				})
			).status,
		).toBe(409);

		// Reject o2: invalid reason 400, default reason 'unreadable', explicit reason works, deletes R2 slip
		expect(
			(
				await callWorker("POST", `/api/admin/promptpay/${o2.id}/decide`, {
					headers: auth,
					body: { action: "reject", reason: "bogus" },
					envOverrides: adminEnv,
				})
			).status,
		).toBe(400);
		const rejectRes = await callWorker("POST", `/api/admin/promptpay/${o2.id}/decide`, {
			headers: auth,
			body: { action: "reject", reason: "amount" },
			envOverrides: adminEnv,
		});
		expect(rejectRes.status).toBe(200);
		expect(await rejectRes.json()).toEqual({ ok: true, status: "rejected", reason: "amount" });
		const o2Row = await env.DB.prepare("SELECT status, reason, slip_key FROM pp_order WHERE id = ?").bind(o2.id).first<{ status: string; reason: string; slip_key: string | null }>();
		expect(o2Row).toEqual({ status: "rejected", reason: "amount", slip_key: null });

		// Approve o3 with already-claimed used_slip hash -> 409 duplicate_slip, rejects order & deletes slip
		const dupApprove = await callWorker("POST", `/api/admin/promptpay/${o3.id}/decide`, {
			headers: auth,
			body: { action: "approve" },
			envOverrides: adminEnv,
		});
		expect(dupApprove.status).toBe(409);
		expect(await dupApprove.json()).toEqual({ error: "duplicate_slip" });
		const o3Row = await env.DB.prepare("SELECT status, reason, slip_key FROM pp_order WHERE id = ?").bind(o3.id).first<{ status: string; reason: string; slip_key: string | null }>();
		expect(o3Row).toEqual({ status: "rejected", reason: "duplicate", slip_key: null });
		expect(r2.store.size).toBe(0);
	});

	it("maps TimeoutError during EasySlip response body reading to unavailable", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
			ok: true,
			status: 200,
			json: async () => {
				const err = new Error("body timeout");
				err.name = "TimeoutError";
				throw err;
			},
		} as unknown as Response);
		try {
			const res = await realRead(
				{ ...(env as unknown as WorkerEnv), SLIP_VERIFY_KEY: "test-key" } as unknown as WorkerEnv,
				new TextEncoder().encode("img").buffer,
				"image/png",
			);
			expect(res).toEqual({ ok: false, reason: "unavailable" });
		} finally {
			fetchSpy.mockRestore();
		}
	});
});

describe("PromptPay security hardening (wave 0)", () => {
	it("checks receiver, receiver name, too_old, and missing receiver/name strictly before amount", async () => {
		const { checkSlip } = await import("../src/promptpay");
		const baseEnv = env as unknown as WorkerEnv;
		const order = { amount_thb: 245, created_at: Date.now() };

		// Wrong receiver + wrong amount -> receiver (not amount)
		expect(
			checkSlip(baseEnv, order, { transRef: "C1", amount: 1, paidAt: Date.now(), receiver: ["xxx-xxx-9999"], receiverNames: VALID_NAME }),
		).toBe("receiver");
		// Masked suffix / shifted digits + wrong amount -> receiver
		expect(
			checkSlip(baseEnv, order, { transRef: "C2", amount: 1, paidAt: Date.now(), receiver: ["081-5678-xxxx"], receiverNames: VALID_NAME }),
		).toBe("receiver");
		expect(
			checkSlip(baseEnv, order, { transRef: "C3", amount: 1, paidAt: Date.now(), receiver: ["xxx-x-x5678-x"], receiverNames: VALID_NAME }),
		).toBe("receiver");
		expect(
			checkSlip(baseEnv, order, { transRef: "C4", amount: 1, paidAt: Date.now(), receiver: ["099-xxx-5678"], receiverNames: VALID_NAME }),
		).toBe("receiver");
		// Valid +66 prefix / 0066 prefix match
		expect(
			checkSlip(baseEnv, order, { transRef: "C5", amount: 245, paidAt: Date.now(), receiver: ["+66812345678"], receiverNames: VALID_NAME }),
		).toBeNull();
		// Substring spoof names -> receiver
		for (const spoof of ["Formula Lab", "MyFormula L", "ฟอร์มูล่าเอ็กซ์", "เอ็กซ์ฟอร์มูล่า", "ฟอร์มูล่าส์"]) {
			expect(
				checkSlip(baseEnv, order, { transRef: "CN", amount: 1, paidAt: Date.now(), receiver: ["xxx-xxx-5678"], receiverNames: [spoof] }),
				spoof,
			).toBe("receiver");
		}
		// Valid token boundary & zero-width stripping
		expect(
			checkSlip(baseEnv, order, { transRef: "CN2", amount: 245, paidAt: Date.now(), receiver: ["xxx-xxx-5678"], receiverNames: ["บจก.ฟอร์\u200bมูล่า จำกัด"] }),
		).toBeNull();
		// too_old + wrong amount -> too_old
		expect(
			checkSlip(baseEnv, order, { transRef: "CT", amount: 1, paidAt: Date.now() - 3_600_000, receiver: ["xxx-xxx-5678"], receiverNames: VALID_NAME }),
		).toBe("too_old");
		// Missing receiver or name + wrong amount -> review
		expect(
			checkSlip(baseEnv, order, { transRef: "CR", amount: 1, paidAt: Date.now(), receiver: [], receiverNames: VALID_NAME }),
		).toBe("review");
		expect(
			checkSlip(baseEnv, order, { transRef: "CR2", amount: 1, paidAt: Date.now(), receiver: ["xxx-xxx-5678"], receiverNames: [] }),
		).toBe("review");
		// Valid receiver, name, time + wrong amount -> amount
		expect(
			checkSlip(baseEnv, order, { transRef: "CA", amount: 100, paidAt: Date.now(), receiver: ["xxx-xxx-5678"], receiverNames: VALID_NAME }),
		).toBe("amount");
	});

	it("defers SLIP_R2.put on auto-approve, overwrites trans_ref/slip_ref_hash on re-upload, and detects slip_ref_hash duplicates", async () => {
		const r2 = makeMemoryR2();
		const putSpy = vi.spyOn(r2.bucket, "put");
		const u1 = await member("def1");
		const u2 = await member("def2");

		// Auto-approve never writes to R2.
		const oAuto = (await u1.client.post("/api/billing/promptpay", { plan: "month" })).body;
		nextSlip = { ok: true, slip: { transRef: "T-DEF-AUTO", amount: oAuto.amount, paidAt: Date.now(), receiver: ["xxx-xxx-5678"], receiverNames: VALID_NAME } };
		const autoRes = await slipWithEnv(u1.client, oAuto.id, { SLIP_R2: r2.bucket }, JPEG_BYTES);
		expect(((await autoRes.json()) as { status: string }).status).toBe("paid");
		expect(putSpy).toHaveBeenCalledTimes(0);

		// Amount rejection stores slip_ref_hash; another order reusing that slip is rejected as duplicate.
		const oAmt = (await u1.client.post("/api/billing/promptpay", { plan: "month" })).body;
		nextSlip = { ok: true, slip: { transRef: "T-AMT-DUP", amount: 10, paidAt: Date.now(), receiver: ["xxx-xxx-5678"], receiverNames: VALID_NAME } };
		expect(((await (await slipWithEnv(u1.client, oAmt.id, { SLIP_R2: r2.bucket }, JPEG_BYTES)).json()) as { reason: string }).reason).toBe("amount");
		expect(putSpy).toHaveBeenCalledTimes(1);

		const oDup = (await u2.client.post("/api/billing/promptpay", { plan: "month" })).body;
		nextSlip = { ok: true, slip: { transRef: "T-AMT-DUP", amount: oDup.amount, paidAt: Date.now(), receiver: ["xxx-xxx-5678"], receiverNames: VALID_NAME } };
		const dupRes = await slipWithEnv(u2.client, oDup.id, { SLIP_R2: r2.bucket }, JPEG_BYTES_2);
		expect(await dupRes.json()).toMatchObject({ status: "rejected", reason: "duplicate" });

		// Re-uploading an unreadable slip overwrites (does not COALESCE) trans_ref and slip_ref_hash.
		nextSlip = { ok: false, reason: "unreadable" };
		await slipWithEnv(u1.client, oAmt.id, { SLIP_R2: r2.bucket }, JPEG_BYTES_2);
		const cleared = await env.DB.prepare("SELECT trans_ref, slip_ref_hash FROM pp_order WHERE id = ?").bind(oAmt.id).first<{ trans_ref: string | null; slip_ref_hash: string | null }>();
		expect(cleared).toEqual({ trans_ref: null, slip_ref_hash: null });
	});

	it("returns 409 try_again and deletes uploaded slip when concurrent update changes slip_key (CAS)", async () => {
		const r2 = makeMemoryR2();
		const { client } = await member("cas");
		const order = (await client.post("/api/billing/promptpay", { plan: "month" })).body;
		nextSlip = { ok: false, reason: "unavailable" };
		const realDb = env.DB;
		let raced = false;
		const wrappedDb = {
			batch: (stmts: D1PreparedStatement[]) => realDb.batch(stmts),
			exec: (q: string) => realDb.exec(q),
			dump: () => realDb.dump(),
			withSession: (c?: string) => realDb.withSession(c),
			prepare: (sql: string) => {
				if (sql.includes("UPDATE pp_order SET status = ?, reason = ?")) {
					return {
						bind: (...args: unknown[]) => ({
							run: async () => {
								if (!raced) {
									raced = true;
									await realDb.prepare("UPDATE pp_order SET slip_key = 'slips/other/race' WHERE id = ?").bind(order.id).run();
								}
								return realDb.prepare(sql).bind(...args).run();
							},
						}),
					} as unknown as D1PreparedStatement;
				}
				return realDb.prepare(sql);
			},
		} as unknown as D1Database;
		const res = await slipWithEnv(client, order.id, { DB: wrappedDb, SLIP_R2: r2.bucket }, JPEG_BYTES);
		expect(res.status).toBe(409);
		expect(await res.json()).toEqual({ error: "try_again" });
		expect(r2.store.size).toBe(0);
	});

	it("guards /review against payments off, expired orders, amount/duplicate/refunded, and missing slip_key with R2", async () => {
		const r2 = makeMemoryR2();
		const { client } = await member("rvg");
		const o = (await client.post("/api/billing/promptpay", { plan: "month" })).body;

		const offRes = await callWorker("POST", `/api/billing/promptpay/${o.id}/review`, {
			body: {},
			cookie: cookieHeader(client),
			origin: ORIGIN,
			envOverrides: { PAYMENTS_OPEN: "off" },
		});
		expect(offRes.status).toBe(503);

		// amount rejected cannot go to /review
		await env.DB.prepare("UPDATE pp_order SET status = 'rejected', reason = 'amount', slip_key = 'slips/x/1' WHERE id = ?").bind(o.id).run();
		expect((await callWorker("POST", `/api/billing/promptpay/${o.id}/review`, { body: {}, cookie: cookieHeader(client), origin: ORIGIN, envOverrides: { SLIP_R2: r2.bucket } })).status).toBe(409);

		// duplicate rejected cannot go to /review
		await env.DB.prepare("UPDATE pp_order SET reason = 'duplicate' WHERE id = ?").bind(o.id).run();
		expect((await callWorker("POST", `/api/billing/promptpay/${o.id}/review`, { body: {}, cookie: cookieHeader(client), origin: ORIGIN, envOverrides: { SLIP_R2: r2.bucket } })).status).toBe(409);

		// refunded rejected cannot go to /review
		await env.DB.prepare("UPDATE pp_order SET reason = 'refunded' WHERE id = ?").bind(o.id).run();
		expect((await callWorker("POST", `/api/billing/promptpay/${o.id}/review`, { body: {}, cookie: cookieHeader(client), origin: ORIGIN, envOverrides: { SLIP_R2: r2.bucket } })).status).toBe(409);

		// expired order cannot go to /review
		await env.DB.prepare("UPDATE pp_order SET reason = 'too_old', created_at = ? WHERE id = ?").bind(Date.now() - 25 * 3_600_000, o.id).run();
		expect((await callWorker("POST", `/api/billing/promptpay/${o.id}/review`, { body: {}, cookie: cookieHeader(client), origin: ORIGIN, envOverrides: { SLIP_R2: r2.bucket } })).status).toBe(410);

		// missing slip_key with SLIP_R2 configured -> 400 slip_required
		await env.DB.prepare("UPDATE pp_order SET created_at = ?, slip_key = NULL WHERE id = ?").bind(Date.now(), o.id).run();
		const noSlip = await callWorker("POST", `/api/billing/promptpay/${o.id}/review`, { body: {}, cookie: cookieHeader(client), origin: ORIGIN, envOverrides: { SLIP_R2: r2.bucket } });
		expect(noSlip.status).toBe(400);
		expect(await noSlip.json()).toEqual({ error: "slip_required" });
	});

	it("hashes optional admin transRef into used_slip on manual approve and hardens /admin/promptpay/:id/slip downloads", async () => {
		const r2 = makeMemoryR2();
		const adminEnv = { SETTINGS_WRITE_TOKEN: "admin-tok", SLIP_R2: r2.bucket };
		const auth = { authorization: "Bearer admin-tok" };
		const u1 = await member("mref1");
		const u2 = await member("mref2");
		const o1 = (await u1.client.post("/api/billing/promptpay", { plan: "month" })).body;
		const o2 = (await u2.client.post("/api/billing/promptpay", { plan: "month" })).body;
		nextSlip = { ok: false, reason: "unavailable" };
		await slipWithEnv(u1.client, o1.id, { SLIP_R2: r2.bucket }, JPEG_BYTES);
		await slipWithEnv(u2.client, o2.id, { SLIP_R2: r2.bucket }, JPEG_BYTES_2);

		// Bad transRef type -> 400
		expect(
			(
				await callWorker("POST", `/api/admin/promptpay/${o1.id}/decide`, {
					headers: auth,
					body: { action: "approve", transRef: 12345 },
					envOverrides: adminEnv,
				})
			).status,
		).toBe(400);

		// Check slip download hardening: CSP + Content-Type allowlist + slips/ prefix check.
		const slipKey = (await env.DB.prepare("SELECT slip_key FROM pp_order WHERE id = ?").bind(o1.id).first<{ slip_key: string }>())!.slip_key;
		r2.store.get(slipKey)!.contentType = "text/html";
		const htmlRes = await callWorker("GET", `/api/admin/promptpay/${o1.id}/slip`, { headers: auth, envOverrides: adminEnv });
		expect(htmlRes.status).toBe(200);
		expect(htmlRes.headers.get("content-type")).toBe("application/octet-stream");
		expect(htmlRes.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox; frame-ancestors 'none'");

		await env.DB.prepare("UPDATE pp_order SET slip_key = 'kru/content/secret.json' WHERE id = ?").bind(o1.id).run();
		expect((await callWorker("GET", `/api/admin/promptpay/${o1.id}/slip`, { headers: auth, envOverrides: adminEnv })).status).toBe(404);
		await env.DB.prepare("UPDATE pp_order SET slip_key = ? WHERE id = ?").bind(slipKey, o1.id).run();

		// Approve o1 with manual transRef -> stored hashed in used_slip.
		const okRes = await callWorker("POST", `/api/admin/promptpay/${o1.id}/decide`, {
			headers: auth,
			body: { action: "approve", transRef: "MANUAL-REF-99" },
			envOverrides: adminEnv,
		});
		expect(okRes.status).toBe(200);
		expect(await env.DB.prepare("SELECT 1 FROM used_slip WHERE trans_ref_hash = ?").bind(await hashTransRef("MANUAL-REF-99")).first()).not.toBeNull();

		// Approving o2 with the same manual transRef -> 409 duplicate_slip.
		const dupRes = await callWorker("POST", `/api/admin/promptpay/${o2.id}/decide`, {
			headers: auth,
			body: { action: "approve", transRef: "MANUAL-REF-99" },
			envOverrides: adminEnv,
		});
		expect(dupRes.status).toBe(409);
		expect(await dupRes.json()).toEqual({ error: "duplicate_slip" });
	});

	it("enforces ADMIN_SLIPS_TOKEN isolation and emits audit logs on promptpay admin routes", async () => {
		const r2 = makeMemoryR2();
		const u = await member("scoped");
		const o = (await u.client.post("/api/billing/promptpay", { plan: "month" })).body;
		nextSlip = { ok: false, reason: "unavailable" };
		await slipWithEnv(u.client, o.id, { SLIP_R2: r2.bucket }, JPEG_BYTES);
		const scopedEnv = {
			SETTINGS_WRITE_TOKEN: "legacy-tok",
			ADMIN_READ_TOKEN: "read-tok",
			ADMIN_SLIPS_TOKEN: "slips-tok",
			SLIP_R2: r2.bucket,
		};
		expect((await callWorker("GET", "/api/admin/promptpay", { headers: { authorization: "Bearer legacy-tok" }, envOverrides: scopedEnv })).status).toBe(401);
		expect((await callWorker("GET", "/api/admin/promptpay", { headers: { authorization: "Bearer read-tok" }, envOverrides: scopedEnv })).status).toBe(401);
		expect((await callWorker("POST", `/api/admin/promptpay/${o.id}/decide`, { headers: { authorization: "Bearer legacy-tok" }, body: { action: "approve" }, envOverrides: scopedEnv })).status).toBe(401);

		const logs: string[] = [];
		const spy = vi.spyOn(console, "info").mockImplementation((...args) => {
			logs.push(args.map(String).join(" "));
		});
		try {
			const headers = { authorization: "Bearer slips-tok", "x-admin-operator": "slips@beeready.ing\r\n" };
			expect((await callWorker("GET", "/api/admin/promptpay", { headers, envOverrides: scopedEnv })).status).toBe(200);
			expect((await callWorker("GET", `/api/admin/promptpay/${o.id}/slip`, { headers, envOverrides: scopedEnv })).status).toBe(200);
			expect((await callWorker("POST", `/api/admin/promptpay/${o.id}/decide`, { headers, body: { action: "reject", reason: "not_slip" }, envOverrides: scopedEnv })).status).toBe(200);
		} finally {
			spy.mockRestore();
		}
		const audits = logs.map((l) => JSON.parse(l) as Record<string, unknown>).filter((e) => e.event === "admin_audit");
		expect(audits.map((a) => a.action)).toEqual(["promptpay.list", "promptpay.slip_view", "promptpay.decide"]);
		for (const a of audits) {
			expect(a.operator).toBe("slips@beeready.ing");
			expect(JSON.stringify(a)).not.toContain("slips-tok");
		}
	});
});
