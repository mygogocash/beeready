import type { FeaturesResponse, MeResponse, ProgressSummary } from "@beeready/shared";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { Client, answersFor, attempt, signInGuest, unit, validProfile } from "./helpers";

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
	it("reports Google on, LINE off and the test PostHog project in test mode", async () => {
		const res = await new Client().get<FeaturesResponse>("/api/features");
		expect(res.status).toBe(200);
		expect(res.body).toEqual({
			google: true,
			line: false,
			env: "localhost",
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

	it("does not check GET requests", async () => {
		const guest = await signInGuest();
		const res = await guest.request<ProgressSummary>("GET", "/api/progress", undefined, { origin: "https://evil.example" });
		expect(res.status).toBe(200);
	});
});
