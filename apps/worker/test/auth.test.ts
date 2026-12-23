import type { FeaturesResponse, MeResponse, ProgressSummary } from "@beeready/shared";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createAuth } from "../src/auth";
import { lineProvider, sharedOptions } from "../src/auth-options";
import type { Env } from "../src/env";
import { Client, answersFor, attempt, signInGuest, unit, validProfile } from "./helpers";

afterEach(() => vi.restoreAllMocks());

describe("guest sign-in", () => {
	it("POST /api/auth/sign-in/anonymous sets a session cookie, and /api/me shows an anonymous user", async () => {
		const client = new Client();
		const res = await client.post("/api/auth/sign-in/anonymous");
		expect(res.status).toBe(200);
		expect(res.headers.getSetCookie().some((c) => c.startsWith("better-auth.session_token="))).toBe(true);
		expect(client.cookies.get("better-auth.session_token")).toBeTruthy();
		expect(res.body.user).toMatchObject({ isAnonymous: true });

		const me = await client.get<MeResponse>("/api/me");
		expect(me.status).toBe(200);
		expect(me.body.user).toMatchObject({ id: res.body.user.id, isAnonymous: true });

		const row = await env.DB.prepare("SELECT email, is_anonymous FROM user WHERE id = ?")
			.bind(res.body.user.id)
			.first<{ email: string; is_anonymous: number }>();
		expect(row?.is_anonymous).toBe(1);
		expect(row?.email).toMatch(/@guest\.beeready\.invalid$/);
	});

	it("a new guest starts with empty progress", async () => {
		const guest = await signInGuest();
		const me = await guest.me();
		const p = await guest.progress();
		expect(p.userId).toBe(me.id);
		expect(p.profile).toBeNull();
		expect(p.xp).toBe(0);
		expect(p.totals).toEqual({ questions: 0, correct: 0, seconds: 0, attempts: 0, mocks: 0 });
		expect(p.streak).toMatchObject({ current: 0, longest: 0, practisedToday: false });
		expect(p.units).toEqual({});
		expect(p.recentMocks).toEqual([]);
	});

	it("each guest gets their own user and progress", async () => {
		const a = await signInGuest();
		const b = await signInGuest();
		expect((await a.me()).id).not.toBe((await b.me()).id);
		await a.record(attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds)));
		expect((await a.progress()).totals.attempts).toBe(1);
		expect((await b.progress()).totals.attempts).toBe(0);
	});

	it("a guest cannot sign in anonymously again", async () => {
		const guest = await signInGuest();
		const res = await guest.post("/api/auth/sign-in/anonymous");
		expect(res.status).toBe(400);
	});

	it("GET /api/me without a cookie returns no user", async () => {
		const res = await new Client().get<MeResponse>("/api/me");
		expect(res.status).toBe(200);
		expect(res.body).toEqual({ user: null });
	});

	it("GET /api/progress without a cookie returns 401", async () => {
		const res = await new Client().get("/api/progress");
		expect(res.status).toBe(401);
		expect(res.body).toEqual({ error: "unauthorized" });
	});

	it.each([
		["PUT", "/api/profile", validProfile],
		["POST", "/api/attempts", attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds))],
		["POST", "/api/reports", { questionId: "ana-001", reason: "typo" }],
		["POST", "/api/progress/reset", undefined],
	])("%s %s without a cookie returns 401", async (method, path, body) => {
		const res = await new Client().request(method, path, body);
		expect(res.status).toBe(401);
	});

	it("rejects a forged session cookie", async () => {
		const client = new Client();
		client.cookies.set("better-auth.session_token", "forged.token");
		expect((await client.get("/api/progress")).status).toBe(401);
	});
});

describe("GET /api/features", () => {
	it("reports Google on, LINE off, AI tutor on, emailVerification off and the test PostHog project in test mode", async () => {
		const res = await new Client().get<FeaturesResponse>("/api/features");
		expect(res.status).toBe(200);
		expect(res.body).toEqual({
			google: true,
			line: false,
			phone: false,
			apple: false,
			appleWeb: false,
			firebase: null,
			tutor: true,
			emailVerification: false,
			env: "localhost",
			maxDevices: 2,
			posthog: { key: "phc_testOnlyKey0123456789abcdef", host: "https://posthog.test.invalid" },
		});
	});
});

describe("origin check", () => {
	it("rejects a POST from another origin with 403 and records nothing", async () => {
		const guest = await signInGuest();
		const res = await guest.post("/api/attempts", attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds)), {
			origin: "https://evil.example",
		});
		expect(res.status).toBe(403);
		expect(res.body).toEqual({ error: "invalid_origin" });
		expect((await guest.progress()).totals.attempts).toBe(0);
	});

	it("rejects PUT /api/profile from another origin", async () => {
		const guest = await signInGuest();
		const res = await guest.put("/api/profile", validProfile, { origin: "https://evil.example" });
		expect(res.status).toBe(403);
		expect((await guest.progress()).profile).toBeNull();
	});

	it("rejects auth endpoints from another origin before Better Auth runs", async () => {
		const client = new Client();
		const res = await client.post("/api/auth/sign-in/anonymous", undefined, { origin: "https://evil.example" });
		expect(res.status).toBe(403);
		expect(res.body).toEqual({ error: "invalid_origin" });
		expect(client.cookies.size).toBe(0);
	});

	it("accepts a POST with no Origin header (non-browser clients)", async () => {
		const guest = await signInGuest();
		const res = await guest.post("/api/attempts", attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds)), {
			origin: null,
		});
		expect(res.status).toBe(201);
	});

	it("native sign-out (cookie, no Origin) works only with the native marker", async () => {
		const guest = await signInGuest();
		const bare = await guest.post("/api/auth/sign-out", {}, { origin: null });
		expect(bare.status).toBe(403);
		const native = await guest.post("/api/auth/sign-out", {}, { origin: null, headers: { "x-br-native": "1" } });
		expect(native.status).toBe(200);
	});

	it("the native marker never lets a foreign origin through", async () => {
		const guest = await signInGuest();
		const res = await guest.post("/api/auth/sign-out", {}, { origin: "https://evil.example", headers: { "x-br-native": "1" } });
		expect(res.status).toBe(403);
		const cross = await guest.post("/api/auth/sign-out", {}, { origin: null, headers: { "x-br-native": "1", "sec-fetch-site": "cross-site" } });
		expect(cross.status).toBe(403);
	});

	it("refuses a guessable password on sign-up, and accepts a normal one", async () => {
		const weak = await new Client().post("/api/auth/sign-up/email", { name: "w", email: `weak-${Date.now()}@example.com`, password: "password123" });
		expect(weak.status).toBe(400);
		expect(weak.body.code).toBe("PASSWORD_TOO_WEAK");
		const ok = await new Client().post("/api/auth/sign-up/email", { name: "w", email: `ok-${Date.now()}@example.com`, password: "honey-pass-123" });
		expect(ok.status).toBe(200);
	});

	it("limits password-reset mails per address, whatever the IP", async () => {
		const email = `limit-${Date.now()}@example.com`;
		const codes: number[] = [];
		for (let i = 0; i < 6; i++) {
			const res = await new Client().post("/api/auth/request-password-reset", { email, redirectTo: "/kru/reset-password" }, { headers: { "cf-connecting-ip": `203.0.113.${i + 1}` } });
			codes.push(res.status);
		}
		expect(codes).toContain(429);
		expect(codes[0]).not.toBe(429);
	});

	it("does not check GET requests", async () => {
		const guest = await signInGuest();
		const res = await guest.request<ProgressSummary>("GET", "/api/progress", undefined, { origin: "https://evil.example" });
		expect(res.status).toBe(200);
	});
});

describe("LINE Login provider invariants", () => {
	const LINE_CHANNEL_ID = "line-test-channel";
	const LINE_CHANNEL_SECRET = "line-test-secret";

	function fakeUnsignedIdToken(payload: Record<string, unknown>): string {
		const b64u = (obj: unknown) => {
			const bytes = new TextEncoder().encode(JSON.stringify(obj));
			return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
		};
		return `${b64u({ alg: "HS256", typ: "JWT" })}.${b64u(payload)}.sig`;
	}

	it("keeps accountLinking disabled and handles real vs missing/empty email safely", () => {
		expect(sharedOptions.account.accountLinking.enabled).toBe(false);
		const opts = lineProvider(LINE_CHANNEL_ID, LINE_CHANNEL_SECRET);
		expect(opts.disableDefaultScope).toBe(true);
		expect(opts.scope).toEqual(["openid", "profile"]);
		expect(opts.mapProfileToUser?.({ sub: "U123", name: "A", email: "real@example.com" } as never)).toEqual({
			email: "real@example.com",
		});
		expect(opts.mapProfileToUser?.({ sub: "U123", name: "A" } as never)).toEqual({
			email: "U123@line.beeready.invalid",
		});
		expect(opts.mapProfileToUser?.({ sub: "U456", name: "B", email: "   " } as never)).toEqual({
			email: "U456@line.beeready.invalid",
		});
	});

	it("creates a LINE user with placeholder email when LINE omits email", async () => {
		const sub = `U${crypto.randomUUID().slice(0, 8)}`;
		const idToken = fakeUnsignedIdToken({ sub, name: "ครูไลน์", picture: "https://example.com/p.png" });
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
			if (url === "https://api.line.me/oauth2/v2.1/verify") {
				return new Response(JSON.stringify({ aud: LINE_CHANNEL_ID, sub }), { status: 200 });
			}
			throw new Error(`unexpected fetch: ${url}`);
		});
		const auth = createAuth({
			...(env as unknown as Env),
			LINE_CHANNEL_ID,
			LINE_CHANNEL_SECRET,
		});
		const res = await auth.handler(
			new Request("http://localhost/api/auth/sign-in/social", {
				method: "POST",
				headers: { "Content-Type": "application/json", Origin: "http://localhost" },
				body: JSON.stringify({ provider: "line", idToken: { token: idToken } }),
			}),
		);
		expect(res.status).toBe(200);
		const body = (await res.json()) as { user: { id: string; email: string } };
		expect(body.user.email).toBe(`${sub.toLowerCase()}@line.beeready.invalid`);
	});

	it("does not silently link a LINE login to an existing password user with the same email", async () => {
		const email = `line-nolink-${crypto.randomUUID()}@example.com`;
		const sub = `U${crypto.randomUUID().slice(0, 8)}`;
		const lineEnv = {
			...(env as unknown as Env),
			LINE_CHANNEL_ID,
			LINE_CHANNEL_SECRET,
		};
		const auth = createAuth(lineEnv);
		const pwRes = await auth.handler(
			new Request("http://localhost/api/auth/sign-up/email", {
				method: "POST",
				headers: { "Content-Type": "application/json", Origin: "http://localhost" },
				body: JSON.stringify({ name: "existing", email, password: "correct horse 8" }),
			}),
		);
		expect(pwRes.status).toBe(200);
		const pwUserId = ((await pwRes.json()) as { user: { id: string } }).user.id;

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
			if (url === "https://api.line.me/oauth2/v2.1/verify") {
				return new Response(JSON.stringify({ aud: LINE_CHANNEL_ID, sub }), { status: 200 });
			}
			throw new Error(`unexpected fetch: ${url}`);
		});

		const lineRes = await auth.handler(
			new Request("http://localhost/api/auth/sign-in/social", {
				method: "POST",
				headers: { "Content-Type": "application/json", Origin: "http://localhost" },
				body: JSON.stringify({ provider: "line", idToken: { token: fakeUnsignedIdToken({ sub, name: "LINE", email }) } }),
			}),
		);
		expect(lineRes.status).not.toBe(200);
		const lineAccounts = await env.DB.prepare("SELECT COUNT(*) AS n FROM account WHERE user_id = ? AND provider_id = 'line'")
			.bind(pwUserId)
			.first<{ n: number }>();
		expect(lineAccounts?.n).toBe(0);
	});
});
