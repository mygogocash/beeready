import type { FeaturesResponse } from "@beeready/shared";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import { isSessionEvicted } from "../src/auth";
import { type Env, LINE_CHANNEL_ID_PLACEHOLDER } from "../src/env";
import worker from "../src/index";
import { ORIGIN, answersFor, attempt, unit, userProgress, validProfile } from "./helpers";

type WorkerEnv = Parameters<typeof worker.fetch>[1];
type IncomingRequest = Parameters<typeof worker.fetch>[0];

const LINE_CHANNEL_ID = "2000000001";
const LINE_CHANNEL_SECRET = "line-test-channel-secret";
const LINE_VERIFY_URL = "https://api.line.me/oauth2/v2.1/verify";

function b64u(obj: unknown): string {
	const bytes = new TextEncoder().encode(JSON.stringify(obj));
	let bin = "";
	for (const b of bytes) bin += String.fromCharCode(b);
	return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fakeLineIdToken(payload: Record<string, unknown>, sig = "sig"): string {
	return `${b64u({ alg: "HS256", typ: "JWT" })}.${b64u(payload)}.${sig}`;
}

function lineEnv(overrides: Partial<Env> = {}): WorkerEnv {
	return {
		...(env as unknown as Env),
		LINE_CHANNEL_ID,
		LINE_CHANNEL_SECRET,
		...overrides,
	} as unknown as WorkerEnv;
}

class LineTestClient {
	readonly cookies = new Map<string, string>();

	constructor(private readonly envOverride: WorkerEnv) {}

	async request<T = any>(method: string, path: string, body?: unknown, origin: string | null = ORIGIN) {
		const headers = new Headers();
		if (body !== undefined) headers.set("content-type", "application/json");
		if (this.cookies.size > 0) headers.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
		if (origin) headers.set("origin", origin);
		const ctx = createExecutionContext();
		Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
		const res = await worker.fetch(
			new Request(`${ORIGIN}${path}`, {
				method,
				headers,
				body: body === undefined ? undefined : JSON.stringify(body),
			}) as IncomingRequest,
			this.envOverride,
			ctx,
		);
		await waitOnExecutionContext(ctx);
		for (const line of res.headers.getSetCookie()) {
			const [pair = "", ...attrs] = line.split(";");
			const eq = pair.indexOf("=");
			if (eq <= 0) continue;
			const name = pair.slice(0, eq).trim();
			const value = pair.slice(eq + 1).trim();
			const expired = value === "" || attrs.some((a) => /^\s*max-age\s*=\s*0\s*$/i.test(a));
			if (expired) this.cookies.delete(name);
			else this.cookies.set(name, value);
		}
		const text = await res.text();
		let parsed: unknown = text;
		try {
			parsed = text ? JSON.parse(text) : null;
		} catch {
			// keep raw text
		}
		return { status: res.status, body: parsed as T, headers: res.headers };
	}

	get<T = any>(path: string) {
		return this.request<T>("GET", path, undefined, null);
	}

	post<T = any>(path: string, body?: unknown) {
		return this.request<T>("POST", path, body, ORIGIN);
	}

	put<T = any>(path: string, body?: unknown) {
		return this.request<T>("PUT", path, body, ORIGIN);
	}
}

function mockLineVerify(handler: (params: URLSearchParams) => Response) {
	return vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		if (url === LINE_VERIFY_URL) {
			const rawBody = init?.body instanceof URLSearchParams ? init.body.toString() : String(init?.body ?? "");
			return handler(new URLSearchParams(rawBody));
		}
		throw new Error(`unexpected outbound fetch in line-auth test: ${url}`);
	});
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("LINE feature flag (/api/features)", () => {
	it.each<[string, Partial<Env>]>([
		["both unset", { LINE_CHANNEL_ID: "", LINE_CHANNEL_SECRET: undefined }],
		["placeholder channel ID with secret set", { LINE_CHANNEL_ID: LINE_CHANNEL_ID_PLACEHOLDER, LINE_CHANNEL_SECRET }],
		["real channel ID without secret", { LINE_CHANNEL_ID, LINE_CHANNEL_SECRET: undefined }],
		["real channel ID with empty secret", { LINE_CHANNEL_ID, LINE_CHANNEL_SECRET: "" }],
	])("returns line: false when %s", async (_label, overrides) => {
		const client = new LineTestClient(lineEnv(overrides));
		const res = await client.get<FeaturesResponse>("/api/features");
		expect(res.status).toBe(200);
		expect(res.body.line).toBe(false);
	});

	it("returns line: true when channel ID and secret are configured", async () => {
		const client = new LineTestClient(lineEnv());
		const res = await client.get<FeaturesResponse>("/api/features");
		expect(res.status).toBe(200);
		expect(res.body.line).toBe(true);
	});
});

describe("LINE ID token rejection", () => {
	it("rejects tampered or invalid ID token when LINE verify returns 400 and creates no session or user", async () => {
		const sub = `Ubad-${crypto.randomUUID().slice(0, 8)}`;
		const verifySpy = mockLineVerify(() => Response.json({ error: "invalid_request", error_description: "Invalid IdToken." }, { status: 400 }));
		const client = new LineTestClient(lineEnv());

		const res = await client.post("/api/auth/sign-in/social", {
			provider: "line",
			idToken: { token: fakeLineIdToken({ sub, name: "Tampered" }, "bad-sig") },
		});
		expect(res.status).toBe(401);
		expect(verifySpy).toHaveBeenCalledTimes(1);
		expect(client.cookies.size).toBe(0);
		const account = await env.DB.prepare("SELECT user_id FROM account WHERE provider_id = 'line' AND account_id = ?").bind(sub).first();
		expect(account).toBeNull();
	});

	it("rejects a wrong-audience token and creates no session or user", async () => {
		const sub = `Uaud-${crypto.randomUUID().slice(0, 8)}`;
		mockLineVerify(() => Response.json({ aud: "9999999999", sub }, { status: 200 }));
		const client = new LineTestClient(lineEnv());

		const res = await client.post("/api/auth/sign-in/social", {
			provider: "line",
			idToken: { token: fakeLineIdToken({ sub, name: "Wrong Aud" }) },
		});
		expect(res.status).toBe(401);
		expect(client.cookies.size).toBe(0);
		const account = await env.DB.prepare("SELECT user_id FROM account WHERE provider_id = 'line' AND account_id = ?").bind(sub).first();
		expect(account).toBeNull();
	});

	it("rejects a token with mismatched nonce and creates no session", async () => {
		const sub = `Unonce-${crypto.randomUUID().slice(0, 8)}`;
		mockLineVerify(() => Response.json({ aud: LINE_CHANNEL_ID, sub, nonce: "other-nonce" }, { status: 200 }));
		const client = new LineTestClient(lineEnv());

		const res = await client.post("/api/auth/sign-in/social", {
			provider: "line",
			idToken: { token: fakeLineIdToken({ sub, name: "Bad Nonce", nonce: "expected-nonce" }), nonce: "expected-nonce" },
		});
		expect(res.status).toBe(401);
		expect(client.cookies.size).toBe(0);
	});

	it("does not accept LINE sign-in or call LINE verify when LINE is unconfigured (placeholder ID)", async () => {
		const verifySpy = mockLineVerify(() => Response.json({ aud: LINE_CHANNEL_ID, sub: "Uignored" }, { status: 200 }));
		const client = new LineTestClient(lineEnv({ LINE_CHANNEL_ID: LINE_CHANNEL_ID_PLACEHOLDER }));

		const res = await client.post("/api/auth/sign-in/social", {
			provider: "line",
			idToken: { token: fakeLineIdToken({ sub: "Uignored", name: "Disabled" }) },
		});
		expect(res.status).not.toBe(200);
		expect(verifySpy).not.toHaveBeenCalled();
		expect(client.cookies.size).toBe(0);
	});
});

describe("LINE sign-in session limit and account linking", () => {
	it("enforces the 2-device session limit across LINE logins and flags the evicted session", async () => {
		const sub = `Ucap-${crypto.randomUUID().slice(0, 8)}`;
		const token = fakeLineIdToken({ sub, name: "ครูไลน์สามเครื่อง" });
		mockLineVerify(() => Response.json({ aud: LINE_CHANNEL_ID, sub }, { status: 200 }));
		const db = (env as unknown as Env).DB;

		const d1 = new LineTestClient(lineEnv());
		const r1 = await d1.post("/api/auth/sign-in/social", { provider: "line", idToken: { token } });
		expect(r1.status).toBe(200);
		expect(r1.headers.get("X-Bee-Sessions-Evicted")).toBeNull();
		const userId: string = r1.body.user.id;
		const d1Cookie = d1.cookies.get("better-auth.session_token")!;

		// Push session 1 earlier so eviction order is deterministic.
		const s1 = await db.prepare("SELECT id FROM session WHERE user_id = ?").bind(userId).first<{ id: string }>();
		await db.prepare("UPDATE session SET created_at = ? WHERE id = ?").bind(Date.now() - 10_000, s1!.id).run();

		const d2 = new LineTestClient(lineEnv());
		const r2 = await d2.post("/api/auth/sign-in/social", { provider: "line", idToken: { token } });
		expect(r2.status).toBe(200);
		expect(r2.body.user.id).toBe(userId);
		expect(r2.headers.get("X-Bee-Sessions-Evicted")).toBeNull();
		const d2Cookie = d2.cookies.get("better-auth.session_token")!;

		const d3 = new LineTestClient(lineEnv());
		const r3 = await d3.post("/api/auth/sign-in/social", { provider: "line", idToken: { token } });
		expect(r3.status).toBe(200);
		expect(r3.body.user.id).toBe(userId);
		expect(r3.headers.get("X-Bee-Sessions-Evicted")).toBe("1");
		const d3Cookie = d3.cookies.get("better-auth.session_token")!;

		const active = await db.prepare("SELECT id FROM session WHERE user_id = ?").bind(userId).all<{ id: string }>();
		expect(active.results).toHaveLength(2);
		expect(active.results.map((r) => r.id)).not.toContain(s1!.id);

		expect(await isSessionEvicted(db, new Headers({ cookie: `better-auth.session_token=${d1Cookie}` }))).toBe(true);
		expect(await isSessionEvicted(db, new Headers({ cookie: `better-auth.session_token=${d2Cookie}` }))).toBe(false);
		expect(await isSessionEvicted(db, new Headers({ cookie: `better-auth.session_token=${d3Cookie}` }))).toBe(false);
	});

	it("moves a guest's progress to the LINE account on sign-in and retires the guest", async () => {
		const sub = `Ulink-${crypto.randomUUID().slice(0, 8)}`;
		mockLineVerify(() => Response.json({ aud: LINE_CHANNEL_ID, sub }, { status: 200 }));
		const client = new LineTestClient(lineEnv());

		const guestRes = await client.post("/api/auth/sign-in/anonymous");
		expect(guestRes.status).toBe(200);
		const guestId: string = guestRes.body.user.id;
		expect((await client.put("/api/profile", validProfile)).status).toBe(200);
		expect((await client.post("/api/attempts", attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds)))).status).toBe(201);

		const lineRes = await client.post("/api/auth/sign-in/social", {
			provider: "line",
			idToken: { token: fakeLineIdToken({ sub, name: "ครูไลน์ย้ายข้อมูล" }) },
		});
		expect(lineRes.status, JSON.stringify(lineRes.body)).toBe(200);
		const lineUserId: string = lineRes.body.user.id;
		expect(lineUserId).not.toBe(guestId);
		expect(lineRes.body.user.isAnonymous).toBe(false);

		const progress = await client.get("/api/progress");
		expect(progress.status).toBe(200);
		expect(progress.body.userId).toBe(lineUserId);
		expect(progress.body.totals.attempts).toBe(1);

		const accountRow = await env.DB.prepare("SELECT user_id FROM account WHERE provider_id = 'line' AND account_id = ?").bind(sub).first("user_id");
		expect(accountRow).toBe(lineUserId);
		expect(await env.DB.prepare("SELECT id FROM user WHERE id = ?").bind(guestId).first()).toBeNull();
		expect((await userProgress(guestId).exportData()).attempts).toHaveLength(0);
	});
});

describe("LINE MINI App LIFF sign-in (/api/auth/line/liff)", () => {
	const LINE_MINI_APP_CHANNEL_ID = "2013293539";
	const LINE_OAUTH_CHANNEL_ID = "2013297080";

	function miniEnv(overrides: Partial<Env> = {}): WorkerEnv {
		return lineEnv({
			LINE_CHANNEL_ID: LINE_OAUTH_CHANNEL_ID,
			LINE_CHANNEL_SECRET,
			LINE_MINI_APP_CHANNEL_ID,
			...overrides,
		});
	}

	it("accepts a MINI App channel ID token, creates a line account with placeholder email, and sets a session cookie", async () => {
		const sub = `Uliff-${crypto.randomUUID().slice(0, 8)}`;
		const verifySpy = mockLineVerify((params) => {
			expect(params.get("client_id")).toBe(LINE_MINI_APP_CHANNEL_ID);
			return Response.json({ iss: "https://access.line.me", aud: LINE_MINI_APP_CHANNEL_ID, sub, name: "ครูมินิแอป" }, { status: 200 });
		});
		const client = new LineTestClient(miniEnv());

		const res = await client.post("/api/auth/line/liff", {
			idToken: fakeLineIdToken({ aud: LINE_MINI_APP_CHANNEL_ID, sub, name: "ครูมินิแอป" }),
		});
		expect(res.status, JSON.stringify(res.body)).toBe(200);
		expect(verifySpy).toHaveBeenCalledTimes(1);
		expect(res.body.ok).toBe(true);
		expect(res.body.user.email).toBe(`${sub.toLowerCase()}@line.beeready.invalid`);
		expect(client.cookies.get("better-auth.session_token")).toBeTruthy();

		const accountRow = await env.DB.prepare("SELECT user_id FROM account WHERE provider_id = 'line' AND account_id = ?").bind(sub).first("user_id");
		expect(accountRow).toBe(res.body.user.id);
	});

	it("resolves Web LINE Login and LINE MINI App with the same sub to the exact same BeeReady user", async () => {
		const sub = `Ushared-${crypto.randomUUID().slice(0, 8)}`;
		mockLineVerify((params) => {
			const cid = params.get("client_id");
			return Response.json({ iss: "https://access.line.me", aud: cid, sub, name: "ครูคนเดียวกัน" }, { status: 200 });
		});

		const webClient = new LineTestClient(miniEnv());
		const webRes = await webClient.post("/api/auth/sign-in/social", {
			provider: "line",
			idToken: { token: fakeLineIdToken({ aud: LINE_OAUTH_CHANNEL_ID, sub, name: "ครูคนเดียวกัน" }) },
		});
		expect(webRes.status).toBe(200);
		const webUserId: string = webRes.body.user.id;

		const miniClient = new LineTestClient(miniEnv());
		const miniRes = await miniClient.post("/api/auth/line/liff", {
			idToken: fakeLineIdToken({ aud: LINE_MINI_APP_CHANNEL_ID, sub, name: "ครูคนเดียวกัน" }),
		});
		expect(miniRes.status).toBe(200);
		expect(miniRes.body.user.id).toBe(webUserId);
	});

	it("rejects tampered tokens, wrong audience, mismatched nonce, and disabled config", async () => {
		const sub = `Uliffbad-${crypto.randomUUID().slice(0, 8)}`;

		// Disabled when neither channel ID is configured
		const disabledClient = new LineTestClient(lineEnv({ LINE_CHANNEL_ID: LINE_CHANNEL_ID_PLACEHOLDER, LINE_MINI_APP_CHANNEL_ID: undefined }));
		const disabledRes = await disabledClient.post("/api/auth/line/liff", {
			idToken: fakeLineIdToken({ aud: LINE_MINI_APP_CHANNEL_ID, sub }),
		});
		expect(disabledRes.status).toBe(503);

		// Wrong audience rejected before calling LINE verify
		const audSpy = mockLineVerify(() => Response.json({ aud: "9999999999", sub }, { status: 200 }));
		const client = new LineTestClient(miniEnv());
		const wrongAud = await client.post("/api/auth/line/liff", {
			idToken: fakeLineIdToken({ aud: "9999999999", sub }),
		});
		expect(wrongAud.status).toBe(401);
		expect(audSpy).not.toHaveBeenCalled();

		// LINE verify returns 400
		mockLineVerify(() => Response.json({ error: "invalid_request" }, { status: 400 }));
		const badSig = await client.post("/api/auth/line/liff", {
			idToken: fakeLineIdToken({ aud: LINE_MINI_APP_CHANNEL_ID, sub }, "bad"),
		});
		expect(badSig.status).toBe(401);
		expect(client.cookies.size).toBe(0);

		// Mismatched nonce
		mockLineVerify(() => Response.json({ iss: "https://access.line.me", aud: LINE_MINI_APP_CHANNEL_ID, sub, nonce: "other" }, { status: 200 }));
		const badNonce = await client.post("/api/auth/line/liff", {
			idToken: fakeLineIdToken({ aud: LINE_MINI_APP_CHANNEL_ID, sub, nonce: "expected" }),
			nonce: "expected",
		});
		expect(badNonce.status).toBe(401);
		expect(client.cookies.size).toBe(0);

		// Missing iss must be rejected
		mockLineVerify(() => Response.json({ aud: LINE_MINI_APP_CHANNEL_ID, sub }, { status: 200 }));
		const missingIss = await client.post("/api/auth/line/liff", {
			idToken: fakeLineIdToken({ aud: LINE_MINI_APP_CHANNEL_ID, sub }),
		});
		expect(missingIss.status).toBe(401);
		expect(client.cookies.size).toBe(0);
	});

	it("refuses silent account linking to an existing password user with the same email", async () => {
		const email = `liff-nolink-${crypto.randomUUID()}@example.com`;
		const sub = `Uconflict-${crypto.randomUUID().slice(0, 8)}`;
		const client = new LineTestClient(miniEnv());

		const pwRes = await client.post("/api/auth/sign-up/email", {
			name: "existing",
			email,
			password: "correct horse 8",
		});
		expect(pwRes.status).toBe(200);
		const pwUserId: string = pwRes.body.user.id;

		mockLineVerify(() => Response.json({ iss: "https://access.line.me", aud: LINE_MINI_APP_CHANNEL_ID, sub, email, name: "LINE" }, { status: 200 }));
		const miniClient = new LineTestClient(miniEnv());
		const liffRes = await miniClient.post("/api/auth/line/liff", {
			idToken: fakeLineIdToken({ aud: LINE_MINI_APP_CHANNEL_ID, sub, email, name: "LINE" }),
		});
		expect(liffRes.status).toBe(409);
		expect(miniClient.cookies.size).toBe(0);

		const lineAccounts = await env.DB.prepare("SELECT COUNT(*) AS n FROM account WHERE user_id = ? AND provider_id = 'line'")
			.bind(pwUserId)
			.first<{ n: number }>();
		expect(lineAccounts?.n).toBe(0);
	});

	it("migrates anonymous guest progress on LIFF sign-in and retires the guest", async () => {
		const sub = `Uliffmove-${crypto.randomUUID().slice(0, 8)}`;
		mockLineVerify(() => Response.json({ iss: "https://access.line.me", aud: LINE_MINI_APP_CHANNEL_ID, sub, name: "ครูย้ายข้อมูล" }, { status: 200 }));
		const client = new LineTestClient(miniEnv());

		const guestRes = await client.post("/api/auth/sign-in/anonymous");
		expect(guestRes.status).toBe(200);
		const guestId: string = guestRes.body.user.id;
		expect((await client.put("/api/profile", validProfile)).status).toBe(200);
		expect((await client.post("/api/attempts", attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds)))).status).toBe(201);

		const liffRes = await client.post("/api/auth/line/liff", {
			idToken: fakeLineIdToken({ aud: LINE_MINI_APP_CHANNEL_ID, sub, name: "ครูย้ายข้อมูล" }),
		});
		expect(liffRes.status, JSON.stringify(liffRes.body)).toBe(200);
		const lineUserId: string = liffRes.body.user.id;
		expect(lineUserId).not.toBe(guestId);

		const progress = await client.get("/api/progress");
		expect(progress.status).toBe(200);
		expect(progress.body.userId).toBe(lineUserId);
		expect(progress.body.totals.attempts).toBe(1);
		expect(await env.DB.prepare("SELECT id FROM user WHERE id = ?").bind(guestId).first()).toBeNull();
	});

	it("enforces the 2-device session limit and sets X-Bee-Sessions-Evicted", async () => {
		const sub = `Uliffcap-${crypto.randomUUID().slice(0, 8)}`;
		const token = fakeLineIdToken({ aud: LINE_MINI_APP_CHANNEL_ID, sub, name: "ครูสามเครื่อง" });
		mockLineVerify(() => Response.json({ iss: "https://access.line.me", aud: LINE_MINI_APP_CHANNEL_ID, sub, name: "ครูสามเครื่อง" }, { status: 200 }));
		const db = (env as unknown as Env).DB;

		const d1 = new LineTestClient(miniEnv());
		const r1 = await d1.post("/api/auth/line/liff", { idToken: token });
		expect(r1.status).toBe(200);
		expect(r1.headers.get("X-Bee-Sessions-Evicted")).toBeNull();
		const userId: string = r1.body.user.id;
		const d1Cookie = d1.cookies.get("better-auth.session_token")!;

		const s1 = await db.prepare("SELECT id FROM session WHERE user_id = ?").bind(userId).first<{ id: string }>();
		await db.prepare("UPDATE session SET created_at = ? WHERE id = ?").bind(Date.now() - 10_000, s1!.id).run();

		const d2 = new LineTestClient(miniEnv());
		const r2 = await d2.post("/api/auth/line/liff", { idToken: token });
		expect(r2.status).toBe(200);
		expect(r2.headers.get("X-Bee-Sessions-Evicted")).toBeNull();

		const d3 = new LineTestClient(miniEnv());
		const r3 = await d3.post("/api/auth/line/liff", { idToken: token });
		expect(r3.status).toBe(200);
		expect(r3.headers.get("X-Bee-Sessions-Evicted")).toBe("1");

		expect(await isSessionEvicted(db, new Headers({ cookie: `better-auth.session_token=${d1Cookie}` }))).toBe(true);
	});

	it("rolls back the newly created user if linking the LINE account fails so retry succeeds", async () => {
		const sub = `Uliffroll-${crypto.randomUUID().slice(0, 8)}`;
		const email = `liff-roll-${crypto.randomUUID().slice(0, 8)}@example.com`;
		const token = fakeLineIdToken({ aud: LINE_MINI_APP_CHANNEL_ID, sub, email, name: "Rollback Test" });
		mockLineVerify(() => Response.json({ iss: "https://access.line.me", aud: LINE_MINI_APP_CHANNEL_ID, sub, email, name: "Rollback Test" }, { status: 200 }));
		const db = (env as unknown as Env).DB;

		await db.prepare(
			`CREATE TRIGGER fail_line_account_once BEFORE INSERT ON account
			 WHEN NEW.provider_id = 'line' AND NEW.account_id = '${sub}'
			 BEGIN SELECT RAISE(ABORT, 'forced_account_failure'); END`,
		).run();
		try {
			const client = new LineTestClient(miniEnv());
			const failed = await client.post("/api/auth/line/liff", { idToken: token });
			expect(failed.status).toBeGreaterThanOrEqual(500);
			const orphan = await db.prepare("SELECT id FROM user WHERE email = ?").bind(email.toLowerCase()).first();
			expect(orphan).toBeNull();
		} finally {
			await db.prepare("DROP TRIGGER IF EXISTS fail_line_account_once").run();
		}

		const retryClient = new LineTestClient(miniEnv());
		const ok = await retryClient.post("/api/auth/line/liff", { idToken: token });
		expect(ok.status, JSON.stringify(ok.body)).toBe(200);
	});
});
