import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createAuth } from "../src/auth";
import type { Env } from "../src/env";
import { cleanupUnverified, UNVERIFIED_DAYS } from "../src/unverified-cleanup";

const ORIGIN = "http://localhost";
const withMail = { ...(env as unknown as Env), RESEND_API_KEY: "re_test_key" };

function post(path: string, body: unknown) {
	return new Request(`${ORIGIN}/api/auth${path}`, {
		method: "POST",
		headers: { "Content-Type": "application/json", Origin: ORIGIN },
		body: JSON.stringify(body),
	});
}

afterEach(() => vi.restoreAllMocks());

describe("email sign-up with a mail sender", () => {
	it("sends a verification link, refuses sign-in until verified, and answers a taken email like a new one", async () => {
		const sent: { to: string[]; text: string }[] = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
			expect(url).toBe("https://api.resend.com/emails");
			expect(new Headers(init?.headers).get("authorization")).toBe("Bearer re_test_key");
			sent.push(JSON.parse(String(init?.body)) as { to: string[]; text: string });
			return new Response(JSON.stringify({ id: "m1" }), { status: 200 });
		});
		const auth = createAuth(withMail);
		const email = `verify-${crypto.randomUUID()}@example.com`;
		const first = await auth.handler(post("/sign-up/email", { name: "มายด์", email, password: "correct horse 8" }));
		expect(first.status).toBe(200);
		const body = (await first.json()) as { token: string | null };
		expect(body.token).toBeNull();
		expect(first.headers.get("set-cookie") ?? "").not.toContain("session_token");
		expect(sent).toHaveLength(1);
		expect(sent[0]!.to).toEqual([email]);
		expect(sent[0]!.text).toContain("/verify-email?token=");

		// Not verified: no sign-in (a fresh link is sent instead).
		const signIn = await auth.handler(post("/sign-in/email", { email, password: "correct horse 8" }));
		expect(signIn.status).toBe(403);
		expect(((await signIn.json()) as { code?: string }).code).toBe("EMAIL_NOT_VERIFIED");

		// The same address again: the same kind of answer as a new sign-up (no "already exists").
		const again = await auth.handler(post("/sign-up/email", { name: "x", email, password: "another pass 9" }));
		expect(again.status).toBe(200);
		expect(((await again.json()) as { token: string | null }).token).toBeNull();
	});
});

describe("unverified sign-up clean-up", () => {
	it(`deletes email sign-ups left unverified for ${UNVERIFIED_DAYS} days, and nothing else`, async () => {
		const db = (env as unknown as Env).DB;
		const now = Date.now();
		const old = now - (UNVERIFIED_DAYS + 1) * 86_400_000;
		const add = async (id: string, verified: number, createdAt: number) => {
			await db.prepare(`INSERT INTO user (id, name, email, email_verified, created_at, updated_at, is_anonymous) VALUES (?, 'n', ?, ?, ?, ?, 0)`).bind(id, `${id}@example.com`, verified, createdAt, createdAt).run();
			await db.prepare(`INSERT INTO account (id, account_id, provider_id, user_id, created_at, updated_at) VALUES (?, ?, 'credential', ?, ?, ?)`).bind(`acc-${id}`, id, id, createdAt, createdAt).run();
		};
		const tag = crypto.randomUUID().slice(0, 8);
		await add(`old-${tag}`, 0, old);
		await add(`new-${tag}`, 0, now);
		await add(`ver-${tag}`, 1, old);
		const since = old - 86_400_000;
		// A sign-up older than the go-live time (it signed in at once) is never cleaned up.
		await add(`pre-${tag}`, 0, since - 86_400_000);
		expect(await cleanupUnverified(db, { now, since: 0 })).toBe(0);
		expect(await cleanupUnverified(db, { now, since })).toBeGreaterThanOrEqual(1);
		const left = await db.prepare(`SELECT id FROM user WHERE id LIKE ?`).bind(`%-${tag}`).all<{ id: string }>();
		expect(left.results.map((r) => r.id).sort()).toEqual([`new-${tag}`, `pre-${tag}`, `ver-${tag}`]);
		const accounts = await db.prepare(`SELECT COUNT(*) AS n FROM account WHERE user_id = ?`).bind(`old-${tag}`).first<{ n: number }>();
		expect(accounts?.n).toBe(0);
	});
});

describe("a pre-registered address", () => {
	it("is taken over by the next sign-up, so the first password never works", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ id: "m" }), { status: 200 }));
		const live = { ...withMail, EMAIL_VERIFY_SINCE: String(Date.now() - 60_000) };
		const auth = createAuth(live);
		const email = `pre-${crypto.randomUUID()}@example.com`;
		await auth.handler(post("/sign-up/email", { name: "attacker", email, password: "attacker pass 1" }));
		await auth.handler(post("/sign-up/email", { name: "owner", email, password: "owner pass 22" }));
		const rows = await env.DB.prepare("SELECT name FROM user WHERE email = ?").bind(email).all<{ name: string }>();
		expect(rows.results.map((r) => r.name)).toEqual(["owner"]);
	});
});
