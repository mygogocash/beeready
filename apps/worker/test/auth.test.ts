import type { FeaturesResponse, MeResponse, ProgressSummary } from "@beeready/shared";
import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createAuth } from "../src/auth";
import { lineProvider, sharedOptions } from "../src/auth-options";
import type { Env } from "../src/env";
import { Client, ORIGIN, answersFor, attempt, signInGuest, unit, validProfile } from "./helpers";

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

	it("rejects a cookie-bearing POST without Origin, Sec-Fetch-Site: same-origin, or X-BR-Native: 1 (WSEC-23)", async () => {
		const guest = await signInGuest();
		const attemptBody = attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds));
		const bare = await guest.post("/api/attempts", attemptBody, { origin: null });
		expect(bare.status).toBe(403);
		expect(bare.body).toEqual({ error: "missing_origin" });

		const sameOrigin = await guest.post("/api/attempts", attemptBody, {
			origin: null,
			headers: { "sec-fetch-site": "same-origin" },
		});
		expect(sameOrigin.status).toBe(201);

		const native = await guest.post(
			"/api/attempts",
			attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds)),
			{ origin: null, headers: { "x-br-native": "1" } },
		);
		expect(native.status).toBe(201);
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

describe("auth hardening (wave 2)", () => {
	it("rejects .invalid placeholder emails on email sign-up", async () => {
		const client = new Client();
		for (const email of ["attacker@guest.beeready.invalid", "foo@bar.invalid", "x@phone.beeready.invalid"]) {
			const res = await client.post("/api/auth/sign-up/email", { email, password: "correct horse 8", name: "Test" });
			expect(res.status, email).toBe(400);
		}
	});

	it("returns 413 upfront for oversized /auth/* POST bodies before rate-limit peeking", async () => {
		const client = new Client();
		const big = JSON.stringify({ email: "big@example.com", password: "correct horse 8", pad: "a".repeat(64 * 1024 + 10) });
		expect((await client.request("POST", "/api/auth/sign-in/email", undefined, { raw: big })).status).toBe(413);
		expect((await client.request("POST", "/api/auth/request-password-reset", undefined, { raw: big })).status).toBe(413);
	});

	it("binds native OAuth start/complete with S256 PKCE + CSRF state cookie, keeps session cookies on invalid_state (L9), and ends device_log", async () => {
		const { createExecutionContext, waitOnExecutionContext } = await import("cloudflare:test");
		const workerMod = (await import("../src/index")).default;
		const call = async (url: string, headers?: Record<string, string>) => {
			const ctx = createExecutionContext();
			Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
			const res = await workerMod.fetch(new Request(url, { method: "GET", headers }) as never, env as never, ctx);
			await waitOnExecutionContext(ctx);
			return res;
		};
		const verifier = "v".repeat(64);
		const challenge = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)))))
			.replace(/\+/g, "-")
			.replace(/\//g, "_")
			.replace(/=+$/, "");

		// Missing PKCE params are rejected on native/start.
		const noPkce = await call(`${ORIGIN}/api/auth/native/start?provider=google`);
		expect(noPkce.status).toBe(302);
		expect(noPkce.headers.get("location")).toBe("beeready://auth-callback?error=invalid_pkce");

		const startRes = await call(`${ORIGIN}/api/auth/native/start?provider=google&code_challenge=${challenge}&code_challenge_method=S256`);
		expect(startRes.status, `startRes: ${startRes.headers.get("location")} ${await startRes.clone().text()}`).toBe(302);
		const authLoc = startRes.headers.get("location") ?? "";
		expect(authLoc).toContain("accounts.google.com");
		const setCookies = startRes.headers.getSetCookie();
		const stateCookie = setCookies.find((c) => c.startsWith("beeready_native_state="));
		expect(stateCookie).toBeTruthy();
		expect(stateCookie).toContain("HttpOnly");
		expect(stateCookie).toContain("SameSite=Lax");
		expect(stateCookie).toContain("Path=/api/auth/native/complete");
		expect(stateCookie).toContain("Max-Age=300");
		const statePair = stateCookie!.split(";")[0]!;
		const stateVal = statePair.slice("beeready_native_state=".length);
		const nonce = stateVal.split(".")[0]!;

		// Missing state cookie on complete redirects with error=invalid_state and clears ONLY beeready_native_state (L9).
		const missingRes = await call(`${ORIGIN}/api/auth/native/complete?ns=${nonce}`);
		expect(missingRes.status, `missingRes: ${missingRes.headers.get("location")} ${await missingRes.clone().text()}`).toBe(302);
		expect(missingRes.headers.get("location")).toBe("beeready://auth-callback?error=invalid_state");
		const cleared = missingRes.headers.getSetCookie();
		expect(cleared.some((c) => c.startsWith("__Secure-better-auth.session_data=;"))).toBe(false);
		expect(cleared.some((c) => c.startsWith("better-auth.session_data=;"))).toBe(false);
		expect(cleared.some((c) => c.startsWith("better-auth.session_token=;"))).toBe(false);
		expect(cleared.some((c) => c.startsWith("beeready_native_state=;"))).toBe(true);

		// Valid state cookie + non-anonymous session mints PKCE-bound handoff code, deletes session, and marks device_log ended.
		const member = new Client();
		const signup = await member.post("/api/auth/sign-up/email", {
			email: `native-done-${crypto.randomUUID().slice(0, 8)}@example.com`,
			password: "correct horse 8",
			name: "Native Done",
		});
		expect(signup.status).toBe(200);
		const userId = (await member.me()).id;
		const sess = await env.DB.prepare("SELECT id FROM session WHERE user_id = ?").bind(userId).first<{ id: string }>();
		expect(sess).not.toBeNull();
		const cookieHeader = [...member.cookies].map(([k, v]) => `${k}=${v}`).join("; ") + `; ${statePair}`;
		const okRes = await call(`${ORIGIN}/api/auth/native/complete?ns=${nonce}`, { cookie: cookieHeader });
		expect(okRes.status, `okRes: ${okRes.headers.get("location")} ${await okRes.clone().text()}`).toBe(302);
		const okLoc = okRes.headers.get("location") ?? "";
		expect(okLoc).toMatch(/^beeready:\/\/auth-callback\?code=[0-9a-f]{64}$/);
		expect(okRes.headers.getSetCookie().some((c) => c.startsWith("better-auth.session_data=;"))).toBe(true);
		expect(await env.DB.prepare("SELECT id FROM session WHERE id = ?").bind(sess!.id).first()).toBeNull();
		const dlog = await env.DB.prepare("SELECT ended_at, ended_by FROM device_log WHERE id = ?").bind(sess!.id).first<{ ended_at: number | null; ended_by: string | null }>();
		expect(dlog?.ended_at).toBeGreaterThan(0);
		expect(dlog?.ended_by).toBe("native_handoff");

		// Exchanging the code requires the matching PKCE codeVerifier.
		const code = new URL(okLoc).searchParams.get("code")!;
		const exOk = await new Client().post("/api/auth/native/exchange", { code, codeVerifier: verifier });
		expect(exOk.status).toBe(200);
		expect(exOk.body.user.id).toBe(userId);
	});

	it("verifies sessions via verifySessionFast (valid, forged, expired, updateAge fallback)", async () => {
		const { verifySessionFast } = await import("../src/auth");
		const member = new Client();
		expect((await member.post("/api/auth/sign-in/anonymous")).status).toBe(200);
		const id = (await member.me()).id;
		const cookieHeader = [...member.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
		const workerEnv = env as unknown as Env;

		const fast = await verifySessionFast(workerEnv, env.DB, new Headers({ cookie: cookieHeader }));
		expect(fast).not.toBeNull();
		expect(fast).not.toBe("fallback");
		if (fast && fast !== "fallback") expect(fast.user.id).toBe(id);

		// Forged signature rejected cleanly without DB fallback.
		const forged = await verifySessionFast(workerEnv, env.DB, new Headers({ cookie: "better-auth.session_token=abc.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" }));
		expect(forged).toBeNull();

		// Stale updated_at past updateAge falls back to Better Auth sliding renewal.
		await env.DB.prepare("UPDATE session SET updated_at = ? WHERE user_id = ?").bind(Date.now() - 2 * 86_400_000, id).run();
		expect(await verifySessionFast(workerEnv, env.DB, new Headers({ cookie: cookieHeader }))).toBe("fallback");

		// Expired session returns null.
		await env.DB.prepare("UPDATE session SET expires_at = ? WHERE user_id = ?").bind(Date.now() - 1_000, id).run();
		expect(await verifySessionFast(workerEnv, env.DB, new Headers({ cookie: cookieHeader }))).toBeNull();
	});

	it("disables unused Better Auth endpoints via disabledPaths", async () => {
		const member = await signInGuest();
		expect((await member.get("/api/auth/list-sessions")).status).toBe(404);
		expect((await member.post("/api/auth/get-access-token", { providerId: "google" })).status).toBe(404);
		expect((await member.post("/api/auth/refresh-token", { providerId: "google" })).status).toBe(404);
	});

	it("purges push_token rows on /change-password and /reset-password", async () => {
		const member = new Client();
		const email = `pw-push-${crypto.randomUUID().slice(0, 8)}@example.com`;
		const signup = await member.post("/api/auth/sign-up/email", {
			email,
			password: "initial-pass-89",
			name: "Push Owner",
		});
		expect(signup.status).toBe(200);
		const userId = (await member.me()).id;
		const now = Date.now();
		await env.DB.prepare(
			"INSERT INTO push_token (token, user_id, platform, updated_at) VALUES (?, ?, 'ios', ?)",
		).bind(`ExponentPushToken[chg-${userId}]`, userId, now).run();

		const chg = await member.post("/api/auth/change-password", {
			currentPassword: "initial-pass-89",
			newPassword: "updated-pass-99",
		});
		expect(chg.status, JSON.stringify(chg.body)).toBe(200);
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM push_token WHERE user_id = ?").bind(userId).first<{ n: number }>()).toEqual({ n: 0 });

		// Insert another push token and reset password via verification token.
		const resetToken = `rst-${crypto.randomUUID()}`;
		await env.DB.batch([
			env.DB.prepare("INSERT INTO push_token (token, user_id, platform, updated_at) VALUES (?, ?, 'android', ?)").bind(`ExponentPushToken[rst-${userId}]`, userId, now),
			env.DB.prepare("INSERT INTO verification (id, identifier, value, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").bind(
				crypto.randomUUID(),
				`reset-password:${resetToken}`,
				userId,
				now + 60_000,
				now,
				now,
			),
		]);
		const rst = await new Client().post("/api/auth/reset-password", { token: resetToken, newPassword: "final-pass-1234" });
		expect(rst.status, JSON.stringify(rst.body)).toBe(200);
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM push_token WHERE user_id = ?").bind(userId).first<{ n: number }>()).toEqual({ n: 0 });
	});
});
