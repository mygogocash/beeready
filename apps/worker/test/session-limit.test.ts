import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createAuth, hashToken, isSessionEvicted, listUserSessions, revokeUserSession } from "../src/auth";
import type { Env } from "../src/env";
import { forgetSettings, saveSetting } from "../src/kru/settings";

const ORIGIN = "http://localhost";

function post(path: string, body: unknown) {
	return new Request(`${ORIGIN}/api/auth${path}`, {
		method: "POST",
		headers: { "Content-Type": "application/json", Origin: ORIGIN },
		body: JSON.stringify(body),
	});
}

function getCookieValue(res: Response, name = "better-auth.session_token"): string {
	for (const c of res.headers.getSetCookie()) {
		if (c.startsWith(`${name}=`)) return c.slice(name.length + 1).split(";")[0]!;
	}
	throw new Error(`missing cookie ${name}`);
}

afterEach(async () => {
	vi.restoreAllMocks();
	await env.DB.prepare("DELETE FROM kru_setting WHERE key = 'sessions'").run();
	forgetSettings();
});

describe("2-device session limit and helpers", () => {
	it("evicts the oldest session when exceeding maxDevices=2, sets X-Bee-Sessions-Evicted, and records hash", async () => {
		const db = (env as unknown as Env).DB;
		const auth = createAuth(env as unknown as Env);
		const email = `cap-${crypto.randomUUID()}@example.com`;
		const signUp = await auth.handler(post("/sign-up/email", { name: "ครู", email, password: "correct horse 8" }));
		expect(signUp.status).toBe(200);
		const userId = ((await signUp.json()) as { user: { id: string } }).user.id;
		const cookie1 = getCookieValue(signUp);
		const s1 = await db.prepare("SELECT id, token FROM session WHERE user_id = ?").bind(userId).first<{ id: string; token: string }>();
		expect(s1).toBeTruthy();

		// Push s1 slightly earlier so order is deterministic.
		await db.prepare("UPDATE session SET created_at = ? WHERE id = ?").bind(Date.now() - 10_000, s1!.id).run();

		// Device 2: within limit of 2 -> no eviction header.
		const signIn2 = await auth.handler(post("/sign-in/email", { email, password: "correct horse 8" }));
		expect(signIn2.status).toBe(200);
		expect(signIn2.headers.get("X-Bee-Sessions-Evicted")).toBeNull();
		const cookie2 = getCookieValue(signIn2);

		// Device 3: exceeds limit of 2 -> evicts s1 and sets header to 1.
		const signIn3 = await auth.handler(post("/sign-in/email", { email, password: "correct horse 8" }));
		expect(signIn3.status).toBe(200);
		expect(signIn3.headers.get("X-Bee-Sessions-Evicted")).toBe("1");
		const cookie3 = getCookieValue(signIn3);

		const remaining = await db.prepare("SELECT id FROM session WHERE user_id = ? ORDER BY created_at DESC").bind(userId).all<{ id: string }>();
		expect(remaining.results).toHaveLength(2);
		expect(remaining.results.map((r) => r.id)).not.toContain(s1!.id);

		// isSessionEvicted works for both plain and __Secure- prefixed signed cookies.
		expect(await isSessionEvicted(db, new Headers({ cookie: `better-auth.session_token=${cookie1}` }))).toBe(true);
		expect(await isSessionEvicted(db, new Headers({ cookie: `__Secure-better-auth.session_token=${cookie1}` }))).toBe(true);
		expect(await isSessionEvicted(db, new Headers({ cookie: `better-auth.session_token=${cookie2}` }))).toBe(false);
		expect(await isSessionEvicted(db, new Headers({ cookie: `better-auth.session_token=${cookie3}` }))).toBe(false);
		expect(await isSessionEvicted(db, new Headers())).toBe(false);

		// Raw token is never stored in session_eviction; only its SHA-256 hash.
		const evRow = await db.prepare("SELECT token_hash FROM session_eviction WHERE token_hash = ?").bind(await hashToken(s1!.token)).first();
		expect(evRow).toBeTruthy();
		const rawRow = await db.prepare("SELECT token_hash FROM session_eviction WHERE token_hash = ?").bind(s1!.token).first();
		expect(rawRow).toBeNull();
	});

	it("pins the newly created session even when existing sessions tie or are newer (same-ms tie-breaker)", async () => {
		const db = (env as unknown as Env).DB;
		const futureNow = Date.now() + 60_000;
		const auth = createAuth(env as unknown as Env);
		const email = `tie-${crypto.randomUUID()}@example.com`;
		const signUp = await auth.handler(post("/sign-up/email", { name: "ครู", email, password: "correct horse 8" }));
		expect(signUp.status).toBe(200);
		const userId = ((await signUp.json()) as { user: { id: string } }).user.id;
		const s1 = await db.prepare("SELECT id FROM session WHERE user_id = ?").bind(userId).first<{ id: string }>();

		// Force s1 and a lexicographically larger ID to share the exact same created_at (even ahead of signIn3).
		await db.prepare("UPDATE session SET created_at = ? WHERE id = ?").bind(futureNow, s1!.id).run();
		await db
			.prepare("INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES (?, ?, ?, ?, ?, ?)")
			.bind("zzzzzzzz-high-id", futureNow + 86_400_000, `tok-high-${crypto.randomUUID()}`, futureNow, futureNow, userId)
			.run();

		// Third login: newest session MUST survive (pinned via id != created.id), and the tie-breaker
		// keeps 'zzzzzzzz-high-id' over s1 because ORDER BY created_at DESC, id DESC LIMIT 1.
		const signIn3 = await auth.handler(post("/sign-in/email", { email, password: "correct horse 8" }));
		expect(signIn3.status).toBe(200);
		expect(signIn3.headers.get("X-Bee-Sessions-Evicted")).toBe("1");
		const cookie3 = getCookieValue(signIn3);
		expect(await isSessionEvicted(db, new Headers({ cookie: `better-auth.session_token=${cookie3}` }))).toBe(false);
		const left = await db.prepare("SELECT id FROM session WHERE user_id = ?").bind(userId).all<{ id: string }>();
		expect(left.results).toHaveLength(2);
		expect(left.results.map((r) => r.id)).toContain("zzzzzzzz-high-id");
		expect(left.results.map((r) => r.id)).not.toContain(s1!.id);
	});

	it("respects raised maxDevices=3 from admin settings and purges expired sessions first", async () => {
		const db = (env as unknown as Env).DB;
		await saveSetting(db, "sessions", { maxDevices: 3 });
		const auth = createAuth(env as unknown as Env);
		const email = `cap3-${crypto.randomUUID()}@example.com`;
		const signUp = await auth.handler(post("/sign-up/email", { name: "ครู", email, password: "correct horse 8" }));
		const userId = ((await signUp.json()) as { user: { id: string } }).user.id;

		// Add an expired session — must be purged without evicting active devices.
		await db
			.prepare("INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES (?, ?, ?, ?, ?, ?)")
			.bind(`exp-${crypto.randomUUID()}`, Date.now() - 1000, `tok-exp-${crypto.randomUUID()}`, Date.now() - 50_000, Date.now() - 50_000, userId)
			.run();

		const r2 = await auth.handler(post("/sign-in/email", { email, password: "correct horse 8" }));
		expect(r2.headers.get("X-Bee-Sessions-Evicted")).toBeNull();
		const r3 = await auth.handler(post("/sign-in/email", { email, password: "correct horse 8" }));
		expect(r3.headers.get("X-Bee-Sessions-Evicted")).toBeNull();
		const active = await db.prepare("SELECT id FROM session WHERE user_id = ?").bind(userId).all<{ id: string }>();
		expect(active.results).toHaveLength(3);

		const r4 = await auth.handler(post("/sign-in/email", { email, password: "correct horse 8" }));
		expect(r4.headers.get("X-Bee-Sessions-Evicted")).toBe("1");
		const after = await db.prepare("SELECT id FROM session WHERE user_id = ?").bind(userId).all<{ id: string }>();
		expect(after.results).toHaveLength(3);
	});

	it("lists active sessions without tokens and revokes only the owning user's session", async () => {
		const db = (env as unknown as Env).DB;
		const auth = createAuth(env as unknown as Env);
		const emailA = `list-a-${crypto.randomUUID()}@example.com`;
		const emailB = `list-b-${crypto.randomUUID()}@example.com`;
		const userA = ((await (await auth.handler(post("/sign-up/email", { name: "A", email: emailA, password: "correct horse 8" }))).json()) as { user: { id: string } }).user.id;
		await auth.handler(post("/sign-in/email", { email: emailA, password: "correct horse 8" }));
		const userB = ((await (await auth.handler(post("/sign-up/email", { name: "B", email: emailB, password: "correct horse 8" }))).json()) as { user: { id: string } }).user.id;

		// Expired session must not show up in listUserSessions.
		const now = Date.now();
		await db
			.prepare("INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES (?, ?, ?, ?, ?, ?)")
			.bind(`exp-${crypto.randomUUID()}`, now - 5000, `tok-e-${crypto.randomUUID()}`, now - 10_000, now - 10_000, userA)
			.run();

		const sessionsA = await db.prepare("SELECT id FROM session WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC, id DESC").bind(userA, now).all<{ id: string }>();
		const currentId = sessionsA.results[0]!.id;
		const otherId = sessionsA.results[1]!.id;
		const listed = await listUserSessions(db, userA, currentId);
		expect(listed).toHaveLength(2);
		expect(listed[0]).toMatchObject({ id: currentId, current: true });
		expect(listed[1]).toMatchObject({ id: otherId, current: false });
		expect("token" in listed[0]!).toBe(false);

		// User B cannot revoke User A's session.
		expect(await revokeUserSession(db, userB, otherId)).toBe(false);
		expect((await db.prepare("SELECT ended_at FROM device_log WHERE id = ?").bind(otherId).first<{ ended_at: number | null }>())?.ended_at).toBeNull();
		// User A can revoke their own session once and marks device_log ended.
		expect(await revokeUserSession(db, userA, otherId)).toBe(true);
		const ended = await db.prepare("SELECT ended_at, ended_by FROM device_log WHERE id = ?").bind(otherId).first<{ ended_at: number | null; ended_by: string | null }>();
		expect(ended?.ended_at).toBeGreaterThan(0);
		expect(ended?.ended_by).toBe("user");
		expect(await revokeUserSession(db, userA, otherId)).toBe(false);
		expect(await listUserSessions(db, userA, currentId)).toHaveLength(1);
	});
});
