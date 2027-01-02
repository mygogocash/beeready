import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import type { Env } from "../src/env";
import worker from "../src/index";
import { Client, ORIGIN, inOneRateLimitWindow } from "./helpers";

type WorkerEnv = Parameters<typeof worker.fetch>[1];
type IncomingRequest = Parameters<typeof worker.fetch>[0];

async function callRaw(
	method: string,
	path: string,
	opts: {
		body?: unknown;
		raw?: BodyInit;
		headers?: Record<string, string>;
		cookie?: string;
		origin?: string | null;
		envOverrides?: Partial<Env>;
	} = {},
) {
	const ctx = createExecutionContext();
	Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
	const headers = new Headers(opts.headers);
	if (opts.cookie) headers.set("cookie", opts.cookie);
	if (opts.body !== undefined && !headers.has("content-type")) headers.set("content-type", "application/json");
	if (opts.origin !== null && method !== "GET" && method !== "HEAD") {
		headers.set("origin", opts.origin ?? ORIGIN);
	}
	const req = new Request(`${ORIGIN}${path}`, {
		method,
		headers,
		body: opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
	}) as IncomingRequest;
	const res = await worker.fetch(
		req,
		{ ...(env as unknown as WorkerEnv), ...opts.envOverrides } as WorkerEnv,
		ctx,
	);
	await waitOnExecutionContext(ctx);
	const text = await res.text();
	let json: unknown = text;
	try {
		json = text ? JSON.parse(text) : null;
	} catch {
		// non-JSON
	}
	return { status: res.status, headers: res.headers, body: json as any, text };
}

const cookieOf = (client: Client) => [...client.cookies].map(([k, v]) => `${k}=${v}`).join("; ");

describe("H2 auth middleware hardening (rate-limit normalization & Content-Type)", () => {
	it("rejects non-JSON POSTs to JSON auth endpoints with 415", async () => {
		const plain = await callRaw("POST", "/api/auth/sign-in/email", {
			raw: JSON.stringify({ email: "a@example.com", password: "honey-pass-123" }),
			headers: { "content-type": "text/plain" },
		});
		expect(plain.status).toBe(415);
		expect(plain.body).toEqual({ error: "unsupported_media_type" });

		const form = await callRaw("POST", "/api/auth/sign-up/email", {
			raw: "email=a%40example.com&password=honey-pass-123&name=A",
			headers: { "content-type": "application/x-www-form-urlencoded" },
		});
		expect(form.status).toBe(415);

		const noCtBody = await callRaw("POST", "/api/auth/sign-in/email", {
			raw: JSON.stringify({ email: "a@example.com", password: "honey-pass-123" }),
		});
		expect(noCtBody.status).toBe(415);

		const noCtEmpty = await callRaw("POST", "/api/auth/sign-in/email", {});
		expect(noCtEmpty.status).toBe(415);
	});

	it("keeps empty POST anonymous sign-in, cookie-less sign-out, and GET auth endpoints working", async () => {
		const anon = await callRaw("POST", "/api/auth/sign-in/anonymous", {});
		expect(anon.status).toBe(200);

		const signOut = await callRaw("POST", "/api/auth/sign-out", {});
		expect(signOut.status).toBe(200);

		const getSession = await callRaw("GET", "/api/auth/get-session");
		expect(getSession.status).toBe(200);
	});

	it("does not allow trailing or duplicate slashes to bypass per-email login limits (10/min)", async () => {
		await inOneRateLimitWindow(60, async () => {
			const email = `slash-login-${crypto.randomUUID().slice(0, 8)}@example.com`;
			const paths = [
				"/api/auth/sign-in/email",
				"/api/auth/sign-in/email/",
				"/api/auth//sign-in/email/",
			];
			const statuses: number[] = [];
			for (let i = 0; i < 12; i++) {
				const res = await callRaw("POST", paths[i % paths.length]!, {
					body: { email, password: "wrong-password-123" },
					headers: { "cf-connecting-ip": `198.51.100.${i + 1}` },
				});
				statuses.push(res.status);
			}
			expect(statuses.slice(0, 10).every((s) => s !== 429)).toBe(true);
			expect(statuses[10]).toBe(429);
			expect(statuses[11]).toBe(429);
		});
	});

	it("shares the 3/min verify-addr bucket across sign-up, send-verification-email, and sign-in when email verification is on", async () => {
		await inOneRateLimitWindow(60, async () => {
			const email = `verify-cap-${crypto.randomUUID().slice(0, 8)}@example.com`;
			const envWithMail = { RESEND_API_KEY: "re_test_key", EMAIL_VERIFICATION: "on" } as Partial<Env>;
			const r1 = await callRaw("POST", "/api/auth/sign-up/email/", {
				body: { email, password: "honey-pass-123", name: "Cap" },
				headers: { "cf-connecting-ip": "198.51.100.21" },
				envOverrides: envWithMail,
			});
			const r2 = await callRaw("POST", "/api/auth/send-verification-email/", {
				body: { email },
				headers: { "cf-connecting-ip": "198.51.100.22" },
				envOverrides: envWithMail,
			});
			const r3 = await callRaw("POST", "/api/auth/sign-in/email/", {
				body: { email, password: "wrong-password-123" },
				headers: { "cf-connecting-ip": "198.51.100.23" },
				envOverrides: envWithMail,
			});
			const r4 = await callRaw("POST", "/api/auth/sign-in/email", {
				body: { email, password: "wrong-password-123" },
				headers: { "cf-connecting-ip": "198.51.100.24" },
				envOverrides: envWithMail,
			});
			expect([r1.status, r2.status, r3.status].every((s) => s !== 429)).toBe(true);
			expect(r4.status).toBe(429);
		});
	});

	it("enforces password-reset 3/min limit across trailing slashes", async () => {
		await inOneRateLimitWindow(60, async () => {
			const email = `pwreset-slash-${crypto.randomUUID().slice(0, 8)}@example.com`;
			const statuses: number[] = [];
			for (let i = 0; i < 4; i++) {
				const path = i % 2 === 0 ? "/api/auth/request-password-reset" : "/api/auth/request-password-reset/";
				const res = await callRaw("POST", path, {
					body: { email, redirectTo: "/kru/reset-password" },
					headers: { "cf-connecting-ip": `198.51.100.${40 + i}` },
				});
				statuses.push(res.status);
			}
			expect(statuses.slice(0, 3).every((s) => s !== 429)).toBe(true);
			expect(statuses[3]).toBe(429);
		});
	});

	it("rate-limits /api/auth/change-password per user across distinct IPs and trailing slashes", async () => {
		await inOneRateLimitWindow(60, async () => {
			const client = new Client();
			const email = `pwchg-${crypto.randomUUID().slice(0, 8)}@example.com`;
			const signup = await client.post("/api/auth/sign-up/email", { email, password: "honey-pass-123", name: "PwChg" });
			expect(signup.status).toBe(200);
			const cookie = cookieOf(client);
			const statuses: number[] = [];
			for (let i = 0; i < 11; i++) {
				const path = i % 2 === 0 ? "/api/auth/change-password" : "/api/auth/change-password/";
				const res = await callRaw("POST", path, {
					cookie,
					body: { currentPassword: "wrong-password-123", newPassword: "new-honey-pass-456" },
					headers: { "cf-connecting-ip": `198.51.100.${60 + i}` },
				});
				statuses.push(res.status);
			}
			expect(statuses.slice(0, 10).every((s) => s !== 429)).toBe(true);
			expect(statuses[10]).toBe(429);
		});
	});
});

describe("pass-slips download hardening", () => {
	it("rejects non-slips/ R2 keys and sanitizes Content-Type with sandbox CSP", async () => {
		const store = new Map<string, { body: Uint8Array; type?: string }>();
		const bucket = {
			async put(key: string, value: ArrayBuffer, opts?: { httpMetadata?: { contentType?: string } }) {
				store.set(key, { body: new Uint8Array(value).slice(), type: opts?.httpMetadata?.contentType });
			},
			async get(key: string) {
				const item = store.get(key);
				return item ? { body: new Response(item.body as BodyInit).body, httpMetadata: { contentType: item.type } } : null;
			},
			async delete(key: string | string[]) {
				for (const k of Array.isArray(key) ? key : [key]) store.delete(k);
			},
		} as unknown as R2Bucket;

		const client = new Client();
		const signup = await client.post("/api/auth/sign-up/email", {
			email: `ps-sec-${crypto.randomUUID().slice(0, 8)}@example.com`,
			password: "honey-pass-123",
			name: "PS Sec",
		});
		const userId = signup.body.user.id as string;
		const badPathId = `pi_${crypto.randomUUID().replaceAll("-", "")}`;
		const badMimeId = `pi_${crypto.randomUUID().replaceAll("-", "")}`;
		const now = Date.now();
		await env.DB.batch([
			env.DB.prepare("INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at, slip_key, slip_at) VALUES (?, ?, 'month', 45, ?, ?, ?, ?, ?)").bind(badPathId, userId, now, now, now + 86_400_000, "kru/content/manifest.json", now),
			env.DB.prepare("INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at, slip_key, slip_at) VALUES (?, ?, 'month', 45, ?, ?, ?, ?, ?)").bind(badMimeId, userId, now, now, now + 86_400_000, `slips/${badMimeId}/x`, now),
		]);
		store.set("kru/content/manifest.json", { body: new TextEncoder().encode("{}"), type: "application/json" });
		store.set(`slips/${badMimeId}/x`, { body: new TextEncoder().encode("<svg/>"), type: "image/svg+xml" });

		const envOverride = { SETTINGS_WRITE_TOKEN: "sec-tok", SLIP_R2: bucket } as Partial<Env>;
		const badPathRes = await callRaw("GET", `/api/admin/pass-slips/${badPathId}/file`, {
			headers: { authorization: "Bearer sec-tok" },
			envOverrides: envOverride,
		});
		expect(badPathRes.status).toBe(404);

		const badMimeRes = await callRaw("GET", `/api/admin/pass-slips/${badMimeId}/file`, {
			headers: { authorization: "Bearer sec-tok" },
			envOverrides: envOverride,
		});
		expect(badMimeRes.status).toBe(200);
		expect(badMimeRes.headers.get("content-type")).toBe("application/octet-stream");
		expect(badMimeRes.headers.get("x-content-type-options")).toBe("nosniff");
		expect(badMimeRes.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox; frame-ancestors 'none'");
	});
});
