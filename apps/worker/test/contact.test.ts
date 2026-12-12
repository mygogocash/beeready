import { CONTACT_LIMITS } from "@beeready/shared";
import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CONTACT_DAILY_LIMIT, CONTACT_RETENTION_DAYS, type StoredContact, ipHash, relinkContactStatement, storeContact } from "../src/contact";
import worker from "../src/index";
import { Client, ORIGIN, signInGuest } from "./helpers";

/**
 * POST /api/contact: the contact form. Stored in D1 and forwarded as a `contact_message` event in
 * Workers Logs; rate-limited per IP (5 a minute, then a daily cap); honeypot posts are dropped.
 * Each test uses its own client IP, so the rate limiter's counters do not leak between tests.
 */

const valid = { name: "สมหญิง", email: "somying@example.com", topic: "usage", message: "หน้าข้อสอบจำลองโหลดไม่ขึ้นค่ะ" };
const DAY_MS = 86_400_000;

let ipCounter = 0;
const newIp = () => `203.0.113.${++ipCounter}`;

interface Sent {
	status: number;
	body: any;
	headers: Headers;
}

async function send(body: unknown, opts: { ip?: string; origin?: string | null; cookie?: string; raw?: string } = {}): Promise<Sent> {
	const headers = new Headers({ "content-type": "application/json", "cf-connecting-ip": opts.ip ?? newIp() });
	const origin = opts.origin === undefined ? ORIGIN : opts.origin;
	if (origin) headers.set("origin", origin);
	if (opts.cookie) headers.set("cookie", opts.cookie);
	const res = await exports.default!.fetch(
		new Request(`${ORIGIN}/api/contact`, { method: "POST", headers, body: opts.raw ?? JSON.stringify(body) }),
	);
	const text = await res.text();
	return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}

interface Row {
	id: string;
	created_at: number;
	topic: string;
	name: string | null;
	email: string;
	message: string;
	user_id: string | null;
	ip_hash: string;
}

const rows = async (email: string) =>
	(await env.DB.prepare("SELECT * FROM contact_message WHERE email = ? ORDER BY created_at").bind(email).all<Row>()).results;

function contactEvents(log: ReturnType<typeof vi.spyOn>) {
	return log.mock.calls
		.map((c: unknown[]) => String(c[0]))
		.filter((l: string) => l.startsWith("{"))
		.map((l: string) => JSON.parse(l))
		.filter((e: { event?: string }) => e.event === "contact_message");
}

afterEach(() => vi.restoreAllMocks());

describe("POST /api/contact", () => {
	it("stores a valid message in D1, logs only its ID and topic, and needs no session", async () => {
		const log = vi.spyOn(console, "log");
		const email = `a-${crypto.randomUUID()}@example.com`;
		const ip = newIp();
		const res = await send({ ...valid, email, message: `  ${valid.message}  ` }, { ip });
		expect(res.status).toBe(201);
		expect(res.body).toEqual({ ok: true });
		expect(res.headers.get("cache-control")).toBe("private, no-store");

		const [row] = await rows(email);
		expect(row).toMatchObject({ topic: "usage", name: "สมหญิง", email, message: valid.message, user_id: null });
		// The IP is kept only as an HMAC.
		expect(row!.ip_hash).toBe(await ipHash(env.BETTER_AUTH_SECRET, ip));
		expect(JSON.stringify(row)).not.toContain(ip);

		// Workers Logs get a notification without personal data: no name, email, text or user ID.
		const events = contactEvents(log);
		expect(events).toEqual([{ event: "contact_message", id: row!.id, topic: "usage" }]);
		const logged = log.mock.calls.map((c) => String(c[0])).join("\n");
		for (const personal of [email, "สมหญิง", valid.message, ip]) expect(logged).not.toContain(personal);
	});

	it("attaches the sender's user ID when they are signed in, without creating a session", async () => {
		const guest = await signInGuest();
		const me = await guest.me();
		const cookie = [...guest.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
		const email = `b-${crypto.randomUUID()}@example.com`;
		const res = await send({ ...valid, email }, { cookie });
		expect(res.status).toBe(201);
		expect((await rows(email))[0]!.user_id).toBe(me.id);
		expect(res.headers.getSetCookie()).toEqual([]);
	});

	it("asks the sender to retry if their session cannot be looked up", async () => {
		const guest = await signInGuest();
		const cookie = [...guest.cookies]
			.filter(([name]) => name.endsWith(".session_token"))
			.map(([name, value]) => `${name}=${value}`)
			.join("; ");
		expect(cookie).not.toBe("");
		const email = `session-${crypto.randomUUID()}@example.com`;
		await env.DB.prepare('ALTER TABLE "session" RENAME TO unavailable_session').run();
		try {
			const res = await send({ ...valid, email }, { cookie });
			expect(res.status).toBe(503);
			expect(res.body).toEqual({ error: "contact_session_unavailable" });
			expect(await rows(email)).toEqual([]);
		} finally {
			await env.DB.prepare('ALTER TABLE unavailable_session RENAME TO "session"').run();
		}
		expect((await send({ ...valid, email }, { cookie })).status).toBe(201);
		expect((await rows(email))[0]!.user_id).toBe((await guest.me()).id);
	});

	it("rejects bad input with the fields that are wrong", async () => {
		const email = `c-${crypto.randomUUID()}@example.com`;
		const cases: [unknown, Record<string, string>][] = [
			[{}, { email: "required", topic: "required", message: "required" }],
			[{ ...valid, email: "not-an-email" }, { email: "invalid" }],
			[{ ...valid, email, topic: "refund" }, { topic: "invalid" }],
			[{ ...valid, email, message: "สั้น" }, { message: "too_short" }],
			[{ ...valid, email, message: "ก".repeat(CONTACT_LIMITS.messageMax + 1) }, { message: "too_long" }],
			[{ ...valid, email, name: "ก".repeat(CONTACT_LIMITS.name + 1) }, { name: "too_long" }],
			[[valid], { email: "required", topic: "required", message: "required" }],
		];
		for (const [body, fields] of cases) {
			const res = await send(body);
			expect(res.status, JSON.stringify(body).slice(0, 80)).toBe(400);
			expect(res.body).toEqual({ error: "invalid_contact", fields });
		}
		const notJson = await send(null, { raw: "name=x&email=y" });
		expect(notJson.status).toBe(400);
		expect(notJson.body.error).toBe("invalid_contact");
		expect(await rows(email)).toEqual([]);
	});

	it("rejects a body over 16 KB", async () => {
		const res = await send(null, { raw: JSON.stringify({ ...valid, message: "x".repeat(CONTACT_LIMITS.body) }) });
		expect(res.status).toBe(413);
		expect(res.body).toEqual({ error: "too_large" });
	});

	it("stops reading a streamed body without Content-Length once it passes 16 KB", async () => {
		const email = `big-${crypto.randomUUID()}@example.com`;
		const encoder = new TextEncoder();
		const head = encoder.encode(JSON.stringify({ ...valid, email }).slice(0, -1) + ',"pad":"');
		let pulls = 0;
		// 1 KB chunks for up to 1 MB: the Worker must give up long before the end.
		const stream = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulls++;
				if (pulls === 1) controller.enqueue(head);
				else if (pulls < 1024) controller.enqueue(encoder.encode("x".repeat(1024)));
				else controller.close();
			},
		});
		const req = new Request(`${ORIGIN}/api/contact`, {
			method: "POST",
			headers: { "content-type": "application/json", "cf-connecting-ip": newIp(), origin: ORIGIN },
			body: stream,
		});
		expect(req.headers.get("content-length")).toBeNull();
		const res = await exports.default!.fetch(req);
		expect(res.status).toBe(413);
		expect(await res.json()).toEqual({ error: "too_large" });
		expect(pulls).toBeLessThan(40);
		expect(await rows(email)).toEqual([]);
	});

	it("counts the size limit in bytes: a full-length Thai message (about 6 KB) is accepted", async () => {
		const email = `thai-${crypto.randomUUID()}@example.com`;
		const message = "ก".repeat(CONTACT_LIMITS.messageMax);
		expect(new TextEncoder().encode(message).length).toBeGreaterThan(CONTACT_LIMITS.messageMax * 2);
		const res = await send({ ...valid, email, message });
		expect(res.status).toBe(201);
		expect((await rows(email))[0]?.message).toBe(message);
	});

	it("answers a honeypot post like a real one, but stores and forwards nothing", async () => {
		const log = vi.spyOn(console, "log");
		const email = `d-${crypto.randomUUID()}@example.com`;
		const res = await send({ ...valid, email, website: "https://spam.example" });
		expect(res.status).toBe(201);
		expect(res.body).toEqual({ ok: true });
		expect(await rows(email)).toEqual([]);
		expect(contactEvents(log)).toEqual([]);
		// Even an otherwise invalid honeypot post gets the same answer.
		expect((await send({ website: "x" })).status).toBe(201);
	});

	it("rejects cross-site posts", async () => {
		const res = await send(valid, { origin: "https://evil.example" });
		expect(res.status).toBe(403);
		expect(res.body).toEqual({ error: "invalid_origin" });
	});

	it("is rate-limited per IP: 5 a minute, then 429 with Retry-After", async () => {
		const ip = newIp();
		for (let i = 0; i < 5; i++) {
			// Invalid posts count too: the limit runs before anything is read.
			const res = await send(i % 2 ? valid : {}, { ip });
			expect(res.status, `post ${i + 1}`).not.toBe(429);
		}
		const limited = await send(valid, { ip });
		expect(limited.status).toBe(429);
		expect(limited.body).toEqual({ error: "too_many_messages" });
		expect(limited.headers.get("retry-after")).toBe("60");
		// Another IP is not affected.
		expect((await send(valid)).status).toBe(201);
	});

	it(`caps each IP at ${CONTACT_DAILY_LIMIT} messages in 24 hours`, async () => {
		const ip = newIp();
		const hash = await ipHash(env.BETTER_AUTH_SECRET, ip);
		const now = Date.now();
		const insert = (id: string, createdAt: number) =>
			env.DB.prepare(
				"INSERT INTO contact_message (id, created_at, topic, name, email, message, user_id, ip_hash) VALUES (?, ?, 'other', NULL, 'x@example.com', 'ข้อความเก่า ๆ ทดสอบ', NULL, ?)",
			)
				.bind(id, createdAt, hash)
				.run();
		// Older than a day: does not count.
		for (let i = 0; i < 5; i++) await insert(`old-${ip}-${i}`, now - DAY_MS - 60_000);
		for (let i = 0; i < CONTACT_DAILY_LIMIT - 1; i++) await insert(`new-${ip}-${i}`, now - 3600_000);
		expect((await send(valid, { ip })).status).toBe(201);
		const capped = await send(valid, { ip });
		expect(capped.status).toBe(429);
		expect(capped.body).toEqual({ error: "too_many_messages" });
		expect(capped.headers.get("retry-after")).toBe("3600");
	});

	it("two messages at once cannot both take the last place of the daily cap", async () => {
		const ip = newIp();
		const hash = await ipHash(env.BETTER_AUTH_SECRET, ip);
		const now = Date.now();
		for (let i = 0; i < CONTACT_DAILY_LIMIT - 1; i++) {
			await env.DB.prepare(
				"INSERT INTO contact_message (id, created_at, topic, name, email, message, user_id, ip_hash) VALUES (?, ?, 'other', NULL, 'x@example.com', 'ข้อความเก่า ๆ ทดสอบ', NULL, ?)",
			)
				.bind(`race-${ip}-${i}`, now - 3600_000, hash)
				.run();
		}
		const results = await Promise.all([send(valid, { ip }), send(valid, { ip })]);
		expect(results.map((r) => r.status).sort()).toEqual([201, 429]);
		const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM contact_message WHERE ip_hash = ?").bind(hash).first<{ n: number }>();
		expect(count?.n).toBe(CONTACT_DAILY_LIMIT);
	});

	it(`the daily Cron Trigger deletes messages older than ${CONTACT_RETENTION_DAYS} days`, async () => {
		const log = vi.spyOn(console, "log");
		const now = Date.now();
		const insert = (id: string, createdAt: number) =>
			env.DB.prepare(
				"INSERT INTO contact_message (id, created_at, topic, name, email, message, user_id, ip_hash) VALUES (?, ?, 'other', NULL, 'retention@example.com', 'ข้อความทดสอบการลบ', NULL, 'h')",
			)
				.bind(id, createdAt)
				.run();
		await insert("expired", now - (CONTACT_RETENTION_DAYS + 1) * DAY_MS);
		await insert("kept", now - (CONTACT_RETENTION_DAYS - 1) * DAY_MS);
		const worker = exports.default as unknown as { scheduled(o: { cron: string; scheduledTime: number }): Promise<unknown> };
		await worker.scheduled({ cron: "17 20 * * *", scheduledTime: now });
		expect((await rows("retention@example.com")).map((r) => r.id)).toEqual(["kept"]);
		const entry = log.mock.calls.map((c) => JSON.parse(String(c[0]))).find((e) => e.event === "contact_cleanup");
		expect(entry).toEqual({ event: "contact_cleanup", retentionDays: CONTACT_RETENTION_DAYS, deleted: 1 });
	});
	it("the contact purge still runs when the guest clean-up fails, and the run reports the failure", async () => {
		const log = vi.spyOn(console, "log");
		const now = Date.now();
		await env.DB.prepare(
			"INSERT INTO contact_message (id, created_at, topic, name, email, message, user_id, ip_hash) VALUES ('expired-2', ?, 'other', NULL, 'independent@example.com', 'ข้อความทดสอบการลบ', NULL, 'h')",
		)
			.bind(now - (CONTACT_RETENTION_DAYS + 1) * DAY_MS)
			.run();
		// No ctx.exports: the guest clean-up cannot reach the UserProgress objects and throws.
		const run = worker.scheduled(
			{ cron: "17 20 * * *", scheduledTime: now, noRetry() {} } as ScheduledController,
			env,
			{ waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
		);
		await expect(run).rejects.toThrow();
		expect(await rows("independent@example.com")).toEqual([]);
		const events = log.mock.calls.map((c) => JSON.parse(String(c[0]))).map((e) => e.event);
		expect(events).toContain("contact_cleanup");
		expect(events).not.toContain("guest_cleanup");
	});
	it("re-points only the guest's messages to their new account", async () => {
		const insert = (id: string, userId: string) =>
			env.DB.prepare(
				"INSERT INTO contact_message (id, created_at, topic, name, email, message, user_id, ip_hash) VALUES (?, ?, 'account', NULL, 'relink@example.com', 'ขอย้ายบัญชีไป Google', ?, 'h')",
			)
				.bind(id, Date.now(), userId)
				.run();
		await insert("relink-1", "guest-relink");
		await insert("relink-2", "someone-else");
		await relinkContactStatement(env.DB, "guest-relink", "user-relink").run();
		expect((await rows("relink@example.com")).map((r) => [r.id, r.user_id])).toEqual([
			["relink-1", "user-relink"],
			["relink-2", "someone-else"],
		]);
	});

	it("never attaches a message to an account that is gone: a stale cookie sends it without one", async () => {
		// The account was deleted (or the guest retired by a Google link) after the session check:
		// nothing is stored, and the API asks the sender to retry.
		const email = `gone-${crypto.randomUUID()}@example.com`;
		const message: StoredContact = { id: crypto.randomUUID(), createdAt: Date.now(), userId: "deleted-user", name: valid.name, email, topic: "usage", message: valid.message };
		expect(await storeContact(env.DB, message, "h-gone")).toBe("account_gone");
		expect(await rows(email)).toEqual([]);

		// Another device deletes the account; this browser still has its session cookie (and the
		// 5-minute cookie cache). The session is checked in D1, so the message is sent without a user.
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		const cookie = [...guest.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
		const other = new Client();
		for (const [k, v] of guest.cookies) other.cookies.set(k, v);
		const deleted = await other.post("/api/account/delete", { confirm: "ลบ", userId: id, requestId: crypto.randomUUID() });
		expect(deleted.status, JSON.stringify(deleted.body)).toBe(200);
		const res = await send({ ...valid, email }, { cookie });
		expect(res.status).toBe(201);
		expect((await rows(email)).map((r) => r.user_id)).toEqual([null]);
	});
});
