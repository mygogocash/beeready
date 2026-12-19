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
