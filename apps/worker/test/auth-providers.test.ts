import type { FeaturesResponse } from "@beeready/shared";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { clearAppleSecretCache, mintAppleClientSecret } from "../src/apple-secret";
import { consumeNativeAuthCode, mintNativeAuthCode } from "../src/auth-extensions";
import type { Env } from "../src/env";
import worker from "../src/index";
import {
	FIREBASE_JWKS_URL,
	clearFirebaseJwksCache,
	maskPhoneDisplay,
	normalizeThaiPhone,
	verifyFirebasePhoneToken,
} from "../src/phone-auth";
import { ORIGIN, answersFor, attempt, unit, validProfile } from "./helpers";

type WorkerEnv = Parameters<typeof worker.fetch>[1];
type IncomingRequest = Parameters<typeof worker.fetch>[0];

const TEST_PROJECT = "beeready-test-firebase";
const TEST_API_KEY = "AIzaTestKey123";
const TEST_AUTH_DOMAIN = `${TEST_PROJECT}.firebaseapp.com`;
const TEST_KID = "test-kid-1";

let privateKey: CryptoKey;
let publicJwk: JsonWebKey & { kid: string; alg: string; use: string };
let applePrivatePem: string;
let applePublicKey: CryptoKey;

function b64uBytes(bytes: Uint8Array): string {
	let bin = "";
	for (const b of bytes) bin += String.fromCharCode(b);
	return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64uJson(obj: unknown): string {
	return b64uBytes(new TextEncoder().encode(JSON.stringify(obj)));
}

async function signJwt(payload: Record<string, unknown>, headerOverrides: Record<string, unknown> = {}): Promise<string> {
	const header = { alg: "RS256", kid: TEST_KID, typ: "JWT", ...headerOverrides };
	const signingInput = `${b64uJson(header)}.${b64uJson(payload)}`;
	const sig = new Uint8Array(
		await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(signingInput)),
	);
	return `${signingInput}.${b64uBytes(sig)}`;
}

function phonePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	const now = Math.floor(Date.now() / 1000);
	return {
		iss: `https://securetoken.google.com/${TEST_PROJECT}`,
		aud: TEST_PROJECT,
		sub: `fb-uid-${crypto.randomUUID().slice(0, 8)}`,
		iat: now - 10,
		exp: now + 3600,
		auth_time: now - 10,
		phone_number: "+66812345678",
		firebase: { sign_in_provider: "phone" },
		...overrides,
	};
}

function firebaseEnv(overrides: Partial<Env> = {}): WorkerEnv {
	return {
		...(env as unknown as Env),
		FIREBASE_API_KEY: TEST_API_KEY,
		FIREBASE_AUTH_DOMAIN: TEST_AUTH_DOMAIN,
		FIREBASE_PROJECT_ID: TEST_PROJECT,
		APPLE_BUNDLE_ID: "ing.beeready.app",
		...overrides,
	} as unknown as WorkerEnv;
}

function appleWebEnv(overrides: Partial<Env> = {}): WorkerEnv {
	return {
		...(env as unknown as Env),
		APPLE_BUNDLE_ID: "ing.beeready.app",
		APPLE_CLIENT_ID: "ing.beeready.app.web",
		APPLE_TEAM_ID: "N66J8AA6TA",
		APPLE_KEY_ID: "TESTKEY123",
		APPLE_PRIVATE_KEY: applePrivatePem,
		...overrides,
	} as unknown as WorkerEnv;
}

function derToPem(der: ArrayBuffer): string {
	const bytes = new Uint8Array(der);
	let bin = "";
	for (const b of bytes) bin += String.fromCharCode(b);
	const b64 = btoa(bin);
	const lines = b64.match(/.{1,64}/g) ?? [];
	return `-----BEGIN PRIVATE KEY-----\n${lines.join("\n")}\n-----END PRIVATE KEY-----`;
}

function b64uDecode(input: string): Uint8Array {
	const padded = input.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(input.length / 4) * 4, "=");
	const bin = atob(padded);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

function mockJwks() {
	const origFetch = globalThis.fetch;
	return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
		if (url === FIREBASE_JWKS_URL) {
			return Response.json({ keys: [publicJwk] }, { headers: { "cache-control": "public, max-age=3600" } });
		}
		return origFetch(input, init);
	});
}

class AuthClient {
	readonly cookies = new Map<string, string>();
	constructor(private readonly envOverride: WorkerEnv) {}

	async request<T = any>(method: string, path: string, body?: unknown, origin: string | null = ORIGIN) {
		const headers = new Headers();
		if (body !== undefined) headers.set("content-type", "application/json");
		if (origin) headers.set("origin", origin);
		if (this.cookies.size) {
			headers.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
		}
		const req = new Request(`${ORIGIN}${path}`, {
			method,
			headers,
			body: body === undefined ? undefined : JSON.stringify(body),
		}) as unknown as IncomingRequest;
		const ctx = createExecutionContext();
		const res = await worker.fetch(req, this.envOverride, ctx as unknown as ExecutionContext);
		await waitOnExecutionContext(ctx);
		const setCookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
		for (const sc of setCookies) {
			const [pair] = sc.split(";");
			if (!pair) continue;
			const eq = pair.indexOf("=");
			if (eq === -1) continue;
			const name = pair.slice(0, eq).trim();
			const val = pair.slice(eq + 1).trim();
			if (!val) this.cookies.delete(name);
			else this.cookies.set(name, val);
		}
		const text = await res.text();
		let data: unknown = null;
		try {
			data = text ? JSON.parse(text) : null;
		} catch {
			data = text;
		}
		return { status: res.status, headers: res.headers, body: data as T };
	}

	get<T = any>(path: string) {
		return this.request<T>("GET", path, undefined, null);
	}
	post<T = any>(path: string, body?: unknown, origin: string | null = ORIGIN) {
		return this.request<T>("POST", path, body, origin);
	}
	put<T = any>(path: string, body?: unknown) {
		return this.request<T>("PUT", path, body, ORIGIN);
	}
}

beforeAll(async () => {
	const pair = (await crypto.subtle.generateKey(
		{
			name: "RSASSA-PKCS1-v1_5",
			modulusLength: 2048,
			publicExponent: new Uint8Array([1, 0, 1]),
			hash: "SHA-256",
		},
		true,
		["sign", "verify"],
	)) as CryptoKeyPair;
	privateKey = pair.privateKey;
	const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
	publicJwk = { ...jwk, kid: TEST_KID, alg: "RS256", use: "sig" };

	const ecPair = (await crypto.subtle.generateKey(
		{ name: "ECDSA", namedCurve: "P-256" },
		true,
		["sign", "verify"],
	)) as CryptoKeyPair;
	applePublicKey = ecPair.publicKey;
	applePrivatePem = derToPem((await crypto.subtle.exportKey("pkcs8", ecPair.privateKey)) as ArrayBuffer);
});

afterEach(() => {
	clearFirebaseJwksCache();
	clearAppleSecretCache();
	vi.restoreAllMocks();
});

describe("Thai phone helpers", () => {
	it("normalizes valid Thai mobile numbers to E.164", () => {
		expect(normalizeThaiPhone("081-234-5678")).toBe("+66812345678");
		expect(normalizeThaiPhone("0612345678")).toBe("+66612345678");
		expect(normalizeThaiPhone("099 888 7777")).toBe("+66998887777");
		expect(normalizeThaiPhone("+66812345678")).toBe("+66812345678");
		expect(normalizeThaiPhone("66812345678")).toBe("+66812345678");
		expect(normalizeThaiPhone("021234567")).toBeNull();
		expect(normalizeThaiPhone("12345")).toBeNull();
	});

	it("masks phone numbers for default display names", () => {
		expect(maskPhoneDisplay("+66812345678")).toBe("08x-xxx-5678");
		expect(maskPhoneDisplay("+14155551234")).toBe("ผู้ใช้ ••••1234");
	});
});

describe("verifyFirebasePhoneToken", () => {
	it("accepts a valid RS256 Firebase phone token", async () => {
		const token = await signJwt(phonePayload({ phone_number: "+66891112222" }));
		const verified = await verifyFirebasePhoneToken(token, TEST_PROJECT, { jwksOverride: { keys: [publicJwk] } });
		expect(verified.phoneNumber).toBe("+66891112222");
	});

	it.each([
		["expired token", { exp: Math.floor(Date.now() / 1000) - 10 }, "token_expired"],
		["wrong issuer", { iss: "https://securetoken.google.com/other" }, "invalid_issuer"],
		["wrong audience", { aud: "other-project" }, "invalid_audience"],
		["non-phone provider", { firebase: { sign_in_provider: "google.com" } }, "not_phone_provider"],
		["missing phone number", { phone_number: undefined }, "missing_phone_number"],
	])("rejects %s", async (_label, overrides, expectedErr) => {
		const token = await signJwt(phonePayload(overrides));
		await expect(verifyFirebasePhoneToken(token, TEST_PROJECT, { jwksOverride: { keys: [publicJwk] } })).rejects.toThrow(
			expectedErr,
		);
	});

	it("refreshes cached JWKS once when Firebase rotates the signing key", async () => {
		const rotatedKey = { ...publicJwk, kid: "rotated-kid-1" };
		const oldOnlyJwk = { ...publicJwk, kid: "stale-kid-0" };
		const fetchSpy = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ keys: [oldOnlyJwk] }), {
					status: 200,
					headers: { "cache-control": "max-age=3600" },
				}),
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ keys: [oldOnlyJwk, rotatedKey] }), {
					status: 200,
					headers: { "cache-control": "max-age=3600" },
				}),
			);

		// Prime the cache with the stale key only.
		const staleToken = await signJwt(phonePayload(), { kid: "stale-kid-0" });
		await verifyFirebasePhoneToken(staleToken, TEST_PROJECT, { fetchImpl: fetchSpy });
		expect(fetchSpy).toHaveBeenCalledTimes(1);

		// Now verify a token signed with the rotated kid — should force-refresh JWKS once and succeed.
		const rotatedToken = await signJwt(phonePayload({ phone_number: "+66899990000" }), { kid: "rotated-kid-1" });
		const verified = await verifyFirebasePhoneToken(rotatedToken, TEST_PROJECT, { fetchImpl: fetchSpy });
		expect(verified.phoneNumber).toBe("+66899990000");
		expect(fetchSpy).toHaveBeenCalledTimes(2);

		// A forged token with bad claims or unknown kid during cooldown must NOT trigger extra refreshes.
		const badClaimToken = await signJwt(phonePayload({ aud: "wrong-project" }), { kid: "unknown-kid-9" });
		await expect(verifyFirebasePhoneToken(badClaimToken, TEST_PROJECT, { fetchImpl: fetchSpy })).rejects.toThrow("invalid_audience");
		const unknownKidToken = await signJwt(phonePayload(), { kid: "unknown-kid-during-cooldown" });
		await expect(verifyFirebasePhoneToken(unknownKidToken, TEST_PROJECT, { fetchImpl: fetchSpy })).rejects.toThrow("unknown_signing_key");
		expect(fetchSpy).toHaveBeenCalledTimes(2);
	});

	it("rejects non-object JWT header/payload and malformed base64url cleanly as invalid_token", async () => {
		const arrToken = `${b64uJson([])}.${b64uJson(phonePayload())}.sig`;
		await expect(verifyFirebasePhoneToken(arrToken, TEST_PROJECT, { jwksOverride: { keys: [publicJwk] } })).rejects.toThrow("invalid_token");
		const badSigToken = await signJwt(phonePayload());
		const [h, p] = badSigToken.split(".");
		await expect(verifyFirebasePhoneToken(`${h}.${p}.***bad***`, TEST_PROJECT, { jwksOverride: { keys: [publicJwk] } })).rejects.toThrow("invalid_token");
	});
});

describe("GET /api/features (phone & apple flags)", () => {
	it("reports phone, apple, and public firebase config when configured", async () => {
		const res = await new AuthClient(firebaseEnv()).get<FeaturesResponse>("/api/features");
		expect(res.status).toBe(200);
		expect(res.body.phone).toBe(true);
		expect(res.body.apple).toBe(true);
		expect(res.body.firebase).toEqual({
			apiKey: TEST_API_KEY,
			authDomain: TEST_AUTH_DOMAIN,
			projectId: TEST_PROJECT,
		});
	});
});

describe("POST /api/auth/phone/firebase & native code exchange", () => {
	it("creates a phone user, reuses it on repeat login, and moves guest progress", async () => {
		mockJwks();
		const phone = `+6685${Math.floor(1000000 + Math.random() * 8999999)}`;
		const guest = new AuthClient(firebaseEnv());
		const anon = await guest.post("/api/auth/sign-in/anonymous");
		expect(anon.status).toBe(200);
		await guest.put("/api/profile", validProfile);
		const att = await guest.post("/api/attempts", attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds)));
		expect(att.status).toBe(201);

		const token = await signJwt(phonePayload({ phone_number: phone }));
		const login1 = await guest.post<{ ok: boolean; user: { id: string; name: string } }>("/api/auth/phone/firebase", {
			idToken: token,
		});
		expect(login1.status).toBe(200);
		expect(login1.body.ok).toBe(true);
		const userId = login1.body.user.id;

		// Guest progress moved to phone user
		const prog = await guest.get<{ totals: { attempts: number } }>("/api/progress");
		expect(prog.status).toBe(200);
		expect(prog.body.totals.attempts).toBe(1);

		// Returning login on a fresh client resolves to the exact same user ID
		const second = new AuthClient(firebaseEnv());
		const login2 = await second.post<{ ok: boolean; user: { id: string } }>("/api/auth/phone/firebase", {
			idToken: token,
		});
		expect(login2.status).toBe(200);
		expect(login2.body.user.id).toBe(userId);
	});

	it("mints single-use native handoff codes and rejects replays or expired codes", async () => {
		mockJwks();
		const phone = `+6686${Math.floor(1000000 + Math.random() * 8999999)}`;
		const token = await signJwt(phonePayload({ phone_number: phone }));

		const webClient = new AuthClient(firebaseEnv());
		const issued = await webClient.post<{ ok: boolean; code: string }>("/api/auth/phone/firebase", {
			idToken: token,
			native: true,
		});
		expect(issued.status).toBe(200);
		expect(issued.body.code).toMatch(/^[0-9a-f]{64}$/);

		const nativeClient = new AuthClient(firebaseEnv());
		const exchanged = await nativeClient.post<{ ok: boolean; user: { id: string } }>(
			"/api/auth/native/exchange",
			{ code: issued.body.code },
			null,
		);
		expect(exchanged.status).toBe(200);
		expect(exchanged.body.ok).toBe(true);
		const me = await nativeClient.get<{ user: { id: string } | null }>("/api/me");
		expect(me.status).toBe(200);
		expect(me.body.user?.id).toBe(exchanged.body.user.id);

		// Replay must fail with 401
		const replay = await new AuthClient(firebaseEnv()).post("/api/auth/native/exchange", {
			code: issued.body.code,
		});
		expect(replay.status).toBe(401);

		// Expired code must fail with null
		const expiredCode = await mintNativeAuthCode(env.DB, exchanged.body.user.id, Date.now() - 180_000);
		expect(await consumeNativeAuthCode(env.DB, expiredCode)).toBeNull();
	});

	it("enforces S256 PKCE when codeChallenge is supplied on phone/firebase native handoff", async () => {
		mockJwks();
		const phone = `+6687${Math.floor(1000000 + Math.random() * 8999999)}`;
		const token = await signJwt(phonePayload({ phone_number: phone }));
		const verifier = "z".repeat(64);
		const challenge = b64uBytes(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));

		const badChallenge = await new AuthClient(firebaseEnv()).post("/api/auth/phone/firebase", {
			idToken: token,
			native: true,
			codeChallenge: "too-short",
		});
		expect(badChallenge.status).toBe(400);

		const issued1 = await new AuthClient(firebaseEnv()).post<{ ok: boolean; code: string }>("/api/auth/phone/firebase", {
			idToken: token,
			native: true,
			codeChallenge: challenge,
		});
		expect(issued1.status).toBe(200);
		const wrongVerifier = await new AuthClient(firebaseEnv()).post("/api/auth/native/exchange", {
			code: issued1.body.code,
			codeVerifier: "w".repeat(64),
		});
		expect(wrongVerifier.status).toBe(401);

		const issued2 = await new AuthClient(firebaseEnv()).post<{ ok: boolean; code: string }>("/api/auth/phone/firebase", {
			idToken: token,
			native: true,
			codeChallenge: challenge,
		});
		expect(issued2.status).toBe(200);
		const okEx = await new AuthClient(firebaseEnv()).post("/api/auth/native/exchange", {
			code: issued2.body.code,
			code_verifier: verifier,
		});
		expect(okEx.status).toBe(200);
	});

	it("returns 503 when Firebase Phone Auth is not configured", async () => {
		const res = await new AuthClient(
			firebaseEnv({ FIREBASE_API_KEY: "", FIREBASE_AUTH_DOMAIN: "", FIREBASE_PROJECT_ID: "" }),
		).post("/api/auth/phone/firebase", { idToken: "dummy" });
		expect(res.status).toBe(503);
	});
});

describe("Sign in with Apple (Web & Android OAuth)", () => {
	it("mints a valid ES256 client-secret JWT from both multiline and escaped single-line PEM", async () => {
		const now = 1_760_000_000;
		const escapedPem = applePrivatePem.replace(/\n/g, "\\n");
		for (const pem of [applePrivatePem, escapedPem]) {
			const jwt = await mintAppleClientSecret({
				teamId: "N66J8AA6TA",
				keyId: "TESTKEY123",
				clientId: "ing.beeready.app.web",
				privateKeyPem: pem,
				nowSec: now,
			});
			const parts = jwt.split(".");
			expect(parts).toHaveLength(3);
			const [headerB64, payloadB64, sigB64] = parts as [string, string, string];
			const header = JSON.parse(new TextDecoder().decode(b64uDecode(headerB64)));
			const payload = JSON.parse(new TextDecoder().decode(b64uDecode(payloadB64)));
			expect(header).toEqual({ alg: "ES256", kid: "TESTKEY123", typ: "JWT" });
			expect(payload).toEqual({
				iss: "N66J8AA6TA",
				iat: now,
				exp: now + 300,
				aud: "https://appleid.apple.com",
				sub: "ing.beeready.app.web",
			});
			const sigBytes = b64uDecode(sigB64);
			const valid = await crypto.subtle.verify(
				{ name: "ECDSA", hash: "SHA-256" },
				applePublicKey,
				sigBytes as BufferSource,
				new TextEncoder().encode(`${headerB64}.${payloadB64}`),
			);
			expect(valid).toBe(true);
		}
	});

	it("reports appleWeb flag accurately in GET /api/features", async () => {
		const webRes = await new AuthClient(appleWebEnv()).get<FeaturesResponse>("/api/features");
		expect(webRes.status).toBe(200);
		expect(webRes.body.apple).toBe(true);
		expect(webRes.body.appleWeb).toBe(true);

		const nativeOnlyRes = await new AuthClient(
			firebaseEnv({ APPLE_CLIENT_ID: "", APPLE_PRIVATE_KEY: "" }),
		).get<FeaturesResponse>("/api/features");
		expect(nativeOnlyRes.status).toBe(200);
		expect(nativeOnlyRes.body.apple).toBe(true);
		expect(nativeOnlyRes.body.appleWeb).toBe(false);
	});

	it("starts web Apple OAuth with Services ID and form_post response mode", async () => {
		const res = await new AuthClient(appleWebEnv()).post<{ url: string }>("/api/auth/sign-in/social", {
			provider: "apple",
			callbackURL: "/kru",
		});
		expect(res.status).toBe(200);
		const authUrl = new URL(res.body.url);
		expect(authUrl.origin + authUrl.pathname).toBe("https://appleid.apple.com/auth/authorize");
		expect(authUrl.searchParams.get("client_id")).toBe("ing.beeready.app.web");
		expect(authUrl.searchParams.get("response_mode")).toBe("form_post");
		expect(authUrl.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/api/auth/callback/apple`);
	});

	it("allows Apple cross-site form_post callback and blocks untrusted origins", async () => {
		const applePost = new Request(`${ORIGIN}/api/auth/callback/apple`, {
			method: "POST",
			headers: {
				"content-type": "application/x-www-form-urlencoded",
				origin: "https://appleid.apple.com",
				"sec-fetch-site": "cross-site",
			},
			body: "code=abc&state=xyz",
		}) as unknown as IncomingRequest;
		const ctx1 = createExecutionContext();
		const res1 = await worker.fetch(applePost, appleWebEnv(), ctx1 as unknown as ExecutionContext);
		await waitOnExecutionContext(ctx1);
		expect(res1.status).toBe(302);
		expect(res1.headers.get("location")).toBe(`${ORIGIN}/api/auth/callback/apple?code=abc&state=xyz`);

		const evilPost = new Request(`${ORIGIN}/api/auth/callback/apple`, {
			method: "POST",
			headers: {
				"content-type": "application/x-www-form-urlencoded",
				origin: "https://evil.example",
				"sec-fetch-site": "cross-site",
			},
			body: "code=abc&state=xyz",
		}) as unknown as IncomingRequest;
		const ctx2 = createExecutionContext();
		const res2 = await worker.fetch(evilPost, appleWebEnv(), ctx2 as unknown as ExecutionContext);
		await waitOnExecutionContext(ctx2);
		expect(res2.status).toBe(403);
		expect(await res2.json()).toEqual({ error: "invalid_origin" });
	});

	it("starts native Android Apple OAuth via /api/auth/native/start?provider=apple with S256 PKCE", async () => {
		const verifier = "a".repeat(64);
		const challenge = b64uBytes(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
		const badReq = new Request(`${ORIGIN}/api/auth/native/start?provider=apple`, {
			method: "GET",
		}) as unknown as IncomingRequest;
		const badCtx = createExecutionContext();
		const badRes = await worker.fetch(badReq, appleWebEnv(), badCtx as unknown as ExecutionContext);
		await waitOnExecutionContext(badCtx);
		expect(badRes.status).toBe(302);
		expect(badRes.headers.get("location")).toBe("beeready://auth-callback?error=invalid_pkce");

		const req = new Request(
			`${ORIGIN}/api/auth/native/start?provider=apple&code_challenge=${challenge}&code_challenge_method=S256`,
			{ method: "GET" },
		) as unknown as IncomingRequest;
		const ctx = createExecutionContext();
		const res = await worker.fetch(req, appleWebEnv(), ctx as unknown as ExecutionContext);
		await waitOnExecutionContext(ctx);
		expect(res.status).toBe(302);
		const loc = res.headers.get("location") ?? "";
		const authUrl = new URL(loc);
		expect(authUrl.origin + authUrl.pathname).toBe("https://appleid.apple.com/auth/authorize");
		expect(authUrl.searchParams.get("client_id")).toBe("ing.beeready.app.web");
		const setCookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
		expect(setCookies.length).toBeGreaterThan(0);
	});
});
