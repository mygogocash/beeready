import { env } from "cloudflare:workers";
import { SignJWT } from "jose";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createAuth, hashToken } from "../src/auth";
import { type Env, emailVerificationOn } from "../src/env";
import { resetPasswordMail, verificationMail } from "../src/kru/mail";
import { hashPassword, verifyPassword } from "../src/kru/password";
import { cleanupUnverified, UNVERIFIED_DAYS } from "../src/unverified-cleanup";

const ORIGIN = "http://localhost";
const withMail = { ...(env as unknown as Env), RESEND_API_KEY: "re_test_key", EMAIL_VERIFICATION: "on" };

function post(path: string, body: unknown) {
	return new Request(`${ORIGIN}/api/auth${path}`, {
		method: "POST",
		headers: { "Content-Type": "application/json", Origin: ORIGIN },
		body: JSON.stringify(body),
	});
}

function get(path: string) {
	return new Request(`${ORIGIN}/api/auth${path}`, {
		method: "GET",
		headers: { Origin: ORIGIN },
	});
}

function mockResend() {
	const sent: { to: string[]; subject: string; text: string; html: string }[] = [];
	const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		expect(url).toBe("https://api.resend.com/emails");
		expect(new Headers(init?.headers).get("authorization")).toBe("Bearer re_test_key");
		expect(init?.signal).toBeInstanceOf(AbortSignal);
		sent.push(JSON.parse(String(init?.body)) as { to: string[]; subject: string; text: string; html: string });
		return new Response(JSON.stringify({ id: "m1" }), { status: 200 });
	});
	return { sent, spy };
}

function extractTokenFromMail(text: string): string {
	const match = text.match(/\/verify-email\?token=([^\s&]+)/);
	expect(match?.[1]).toBeTruthy();
	return match![1]!;
}

afterEach(() => vi.restoreAllMocks());

describe("email sign-up with a mail sender", () => {
	it("sends a verification link, refuses sign-in until verified, and answers a taken email like a new one", async () => {
		const { sent } = mockResend();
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

	it("binds verification tokens to user_id and rejects a stale token after replacement (C-1)", async () => {
		const { sent } = mockResend();
		const db = (env as unknown as Env).DB;
		const live = { ...withMail, EMAIL_VERIFY_SINCE: String(Date.now() - 60_000) };
		const auth = createAuth(live);
		const email = `c1-${crypto.randomUUID()}@example.com`;

		// Victim signs up -> U1, link T1.
		const r1 = await auth.handler(post("/sign-up/email", { name: "victim", email, password: "victim pass 11" }));
		expect(r1.status).toBe(200);
		const u1 = await db.prepare("SELECT id FROM user WHERE email = ?").bind(email).first<{ id: string }>();
		expect(u1?.id).toBeTruthy();
		const t1 = extractTokenFromMail(sent[0]!.text);
		const b1 = await db.prepare("SELECT user_id FROM email_verify_binding WHERE token_hash = ?").bind(await hashToken(t1)).first<{ user_id: string }>();
		expect(b1?.user_id).toBe(u1!.id);

		// Attacker replaces unverified U1 -> U2, link T2.
		const r2 = await auth.handler(post("/sign-up/email", { name: "attacker", email, password: "attacker pass 2" }));
		expect(r2.status).toBe(200);
		const u2 = await db.prepare("SELECT id FROM user WHERE email = ?").bind(email).first<{ id: string }>();
		expect(u2?.id).toBeTruthy();
		expect(u2!.id).not.toBe(u1!.id);
		const t2 = extractTokenFromMail(sent[1]!.text);

		// Victim's old link T1 MUST NOT verify U2.
		const staleRes = await auth.handler(get(`/verify-email?token=${encodeURIComponent(t1)}`));
		expect(staleRes.status).toBeGreaterThanOrEqual(400);
		expect((await db.prepare("SELECT email_verified FROM user WHERE id = ?").bind(u2!.id).first<{ email_verified: number }>())?.email_verified).toBe(0);

		// A legacy JWT without userId (not bound to U2 in email_verify_binding) MUST also fail.
		const legacyJwt = await new SignJWT({ email })
			.setProtectedHeader({ alg: "HS256" })
			.setExpirationTime("1h")
			.sign(new TextEncoder().encode(live.BETTER_AUTH_SECRET));
		const legacyRes = await auth.handler(get(`/verify-email?token=${encodeURIComponent(legacyJwt)}`));
		expect(legacyRes.status).toBe(400);
		expect((await db.prepare("SELECT email_verified FROM user WHERE id = ?").bind(u2!.id).first<{ email_verified: number }>())?.email_verified).toBe(0);

		// A token bound to a DIFFERENT user_id MUST fail.
		await db
			.prepare("INSERT INTO email_verify_binding (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
			.bind(await hashToken(legacyJwt), u2!.id, Date.now() - 1000)
			.run();
		const expiredBindingRes = await auth.handler(get(`/verify-email?token=${encodeURIComponent(legacyJwt)}`));
		expect(expiredBindingRes.status).toBe(400);

		// Valid link T2 verifies U2 and deletes its binding row.
		const okRes = await auth.handler(get(`/verify-email?token=${encodeURIComponent(t2)}`));
		expect(okRes.status).toBe(200);
		expect((await db.prepare("SELECT email_verified FROM user WHERE id = ?").bind(u2!.id).first<{ email_verified: number }>())?.email_verified).toBe(1);
		const bindingLeft = await db.prepare("SELECT 1 FROM email_verify_binding WHERE token_hash = ?").bind(await hashToken(t2)).first();
		expect(bindingLeft).toBeNull();
	});

	it("validates callbackURL before replacing an unverified account", async () => {
		mockResend();
		const db = (env as unknown as Env).DB;
		const live = { ...withMail, EMAIL_VERIFY_SINCE: String(Date.now() - 60_000) };
		const auth = createAuth(live);
		const email = `cb-${crypto.randomUUID()}@example.com`;
		await auth.handler(post("/sign-up/email", { name: "owner", email, password: "owner pass 11" }));
		const before = await db.prepare("SELECT id FROM user WHERE email = ?").bind(email).first<{ id: string }>();

		for (const bad of ["https://evil.example/steal", "//evil.example", "/\\evil.example", "javascript:alert(1)", 123]) {
			const res = await auth.handler(post("/sign-up/email", { name: "evil", email, password: "evil pass 22", callbackURL: bad }));
			expect([400, 403], `callbackURL=${String(bad)}`).toContain(res.status);
		}
		// Original pending account was not replaced by the rejected requests.
		const after = await db.prepare("SELECT id FROM user WHERE email = ?").bind(email).first<{ id: string }>();
		expect(after?.id).toBe(before?.id);

		// Valid relative path and same-origin URL are accepted.
		const rel = await auth.handler(post("/sign-up/email", { name: "ok1", email, password: "ok pass 111", callbackURL: "/kru" }));
		expect(rel.status).toBe(200);
		const same = await auth.handler(post("/sign-up/email", { name: "ok2", email, password: "ok pass 222", callbackURL: `${ORIGIN}/kru` }));
		expect(same.status).toBe(200);
	});
});

describe("email sign-up while verifying is off (the default)", () => {
	it("signs in at once, sends no mail and deletes no unverified account, though a mail sender is set", async () => {
		const { sent } = mockResend();
		const live = { ...withMail, EMAIL_VERIFICATION: undefined, EMAIL_VERIFY_SINCE: "1" };
		const auth = createAuth(live);
		const email = `no-verify-${crypto.randomUUID()}@example.com`;
		const made = await auth.handler(post("/sign-up/email", { name: "x", email, password: "correct horse 8" }));
		expect(made.status).toBe(200);
		expect(((await made.json()) as { token: string | null }).token).toBeTruthy();
		expect((await auth.handler(post("/sign-in/email", { email, password: "correct horse 8" }))).status).toBe(200);
		expect(sent).toHaveLength(0);
		expect(emailVerificationOn(live)).toBe(false);

		// Password reset still mails.
		expect((await auth.handler(post("/request-password-reset", { email, redirectTo: `${ORIGIN}/reset` }))).status).toBe(200);
		expect(sent.map((m) => m.to)).toEqual([[email]]);
	});
});

describe("password reset and mail helpers", () => {
	it("sends HTML-escaped Thai verification and reset password emails with timeout signal", async () => {
		const { sent } = mockResend();
		await verificationMail(withMail, { email: "a@example.com", name: "<script>" }, "https://example.com/verify?a=1&b=2");
		await resetPasswordMail(withMail, { email: "b@example.com", name: "<b>ครู</b>" }, "https://example.com/reset?t=1&x=2");
		expect(sent).toHaveLength(2);
		// The approved mail has no greeting: a user-typed name never reaches the HTML.
		expect(sent[0]!.html).not.toContain("<script>");
		expect(sent[0]!.html).toContain("a=1&amp;b=2");
		expect(sent[1]!.subject).toBe("รีเซ็ตรหัสผ่าน BeeReady");
		expect(sent[1]!.text).toContain("1 ชั่วโมง");
		expect(sent[1]!.html).not.toContain("<b>ครู</b>");
		expect(sent[1]!.html).toContain("t=1&amp;x=2");
	});

	it("logs a warning and does not throw on password reset when RESEND_API_KEY is unset", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const withoutMail = { ...(env as unknown as Env), RESEND_API_KEY: undefined };
		const auth = createAuth(withoutMail);
		const email = `reset-no-mail-${crypto.randomUUID()}@example.com`;
		await auth.handler(post("/sign-up/email", { name: "ครู", email, password: "initial pass 1" }));
		const res = await auth.handler(post("/request-password-reset", { email, redirectTo: `${ORIGIN}/reset` }));
		expect(res.status).toBe(200);
		expect(warn).toHaveBeenCalled();
	});

	it("sends a password reset mail when RESEND_API_KEY is set and revokes old sessions on reset", async () => {
		const { sent } = mockResend();
		const db = (env as unknown as Env).DB;
		const auth = createAuth(withMail);
		const email = `reset-mail-${crypto.randomUUID()}@example.com`;
		await auth.handler(post("/sign-up/email", { name: "ครู", email, password: "initial pass 1" }));
		const verifyToken = extractTokenFromMail(sent[0]!.text);
		expect((await auth.handler(get(`/verify-email?token=${encodeURIComponent(verifyToken)}`))).status).toBe(200);

		const signIn = await auth.handler(post("/sign-in/email", { email, password: "initial pass 1" }));
		expect(signIn.status).toBe(200);
		const userId = ((await signIn.json()) as { user: { id: string } }).user.id;

		const reqReset = await auth.handler(post("/request-password-reset", { email, redirectTo: `${ORIGIN}/reset` }));
		expect(reqReset.status).toBe(200);
		expect(sent).toHaveLength(2);
		expect(sent[1]!.subject).toBe("รีเซ็ตรหัสผ่าน BeeReady");
		const resetMatch = sent[1]!.text.match(/\/reset-password\/([^\s?]+)/);
		expect(resetMatch?.[1]).toBeTruthy();

		const reset = await auth.handler(post("/reset-password", { token: resetMatch![1]!, newPassword: "new strong pass 2" }));
		expect(reset.status).toBe(200);

		const sessions = await db.prepare("SELECT COUNT(*) AS n FROM session WHERE user_id = ?").bind(userId).first<{ n: number }>();
		expect(sessions?.n).toBe(0);
	});

	it("rejects malformed password hashes cleanly without throwing", async () => {
		const valid = await hashPassword("secret-pass-1");
		expect(await verifyPassword({ hash: valid, password: "secret-pass-1" })).toBe(true);
		expect(await verifyPassword({ hash: valid, password: "wrong-password" })).toBe(false);
		expect(await verifyPassword({ hash: "pbkdf2-sha256$100000$a$b$extra", password: "x" })).toBe(false);
		expect(await verifyPassword({ hash: "pbkdf2-sha256$100000$%%%$%%%", password: "x" })).toBe(false);
	});
});

describe("unverified sign-up clean-up", () => {
	it(`deletes email sign-ups left unverified for ${UNVERIFIED_DAYS} days, and nothing with pass or promo_claim`, async () => {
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
		await add(`pass-${tag}`, 0, old);
		await db.prepare(`INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at) VALUES (?, ?, 'month', 45, ?, ?, ?)`).bind(`p-${tag}`, `pass-${tag}`, old, old, now + 86_400_000).run();
		await add(`promo-${tag}`, 0, old);
		await db.prepare(`INSERT INTO promo_claim (user_id, kind, claimed_at, expires_at) VALUES (?, 'trial', ?, ?)`).bind(`promo-${tag}`, old, now + 86_400_000).run();
		const since = old - 86_400_000;
		// A sign-up older than the go-live time (it signed in at once) is never cleaned up.
		await add(`pre-${tag}`, 0, since - 86_400_000);
		expect(await cleanupUnverified(db, { now, since: 0 })).toBe(0);
		expect(await cleanupUnverified(db, { now, since })).toBeGreaterThanOrEqual(1);
		const left = await db.prepare(`SELECT id FROM user WHERE id LIKE ?`).bind(`%-${tag}`).all<{ id: string }>();
		expect(left.results.map((r) => r.id).sort()).toEqual([`new-${tag}`, `pass-${tag}`, `pre-${tag}`, `promo-${tag}`, `ver-${tag}`]);
		const accounts = await db.prepare(`SELECT COUNT(*) AS n FROM account WHERE user_id = ?`).bind(`old-${tag}`).first<{ n: number }>();
		expect(accounts?.n).toBe(0);
	});
});

describe("a pre-registered address", () => {
	it("is taken over by the next sign-up, so the first password never works", async () => {
		mockResend();
		const live = { ...withMail, EMAIL_VERIFY_SINCE: String(Date.now() - 60_000) };
		const auth = createAuth(live);
		const email = `pre-${crypto.randomUUID()}@example.com`;
		await auth.handler(post("/sign-up/email", { name: "attacker", email, password: "attacker pass 1" }));
		await auth.handler(post("/sign-up/email", { name: "owner", email, password: "owner pass 22" }));
		const rows = await env.DB.prepare("SELECT name FROM user WHERE email = ?").bind(email).all<{ name: string }>();
		expect(rows.results.map((r) => r.name)).toEqual(["owner"]);
	});
});
