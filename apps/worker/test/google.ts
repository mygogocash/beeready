import { type MockInstance, vi } from "vitest";

/**
 * A stand-in for Google's ID-token issuer. Better Auth's Google provider verifies an ID token
 * against the JWKS at GOOGLE_CERTS_URL (fetched with the global fetch), checks iss, aud = client ID,
 * exp/iat (max age 1h) and requires RS256. The tests generate their own RS256 key pair, serve its
 * public JWK by mocking fetch for that URL, and sign tokens with the private key.
 */
export const GOOGLE_CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
/** GOOGLE_CLIENT_ID in the "test" mode of cloudflare.config.ts. */
export const GOOGLE_CLIENT_ID = "beeready-test.apps.googleusercontent.com";

export interface FakeGoogle {
	kid: string;
	publicJwk: JsonWebKey & { kid: string; alg: string; use: string };
	privateKey: CryptoKey;
}

export async function createFakeGoogle(): Promise<FakeGoogle> {
	const pair = (await crypto.subtle.generateKey(
		{ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
		true,
		["sign", "verify"],
	)) as CryptoKeyPair;
	const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
	const kid = `test-${crypto.randomUUID()}`;
	return { kid, privateKey: pair.privateKey, publicJwk: { kty: jwk.kty, n: jwk.n, e: jwk.e, kid, alg: "RS256", use: "sig" } };
}

/**
 * Serves `keys` at Google's JWKS URL. The Worker under test runs in the same isolate as the tests,
 * so spying on the global fetch reaches Better Auth's outbound request. Any other outbound fetch
 * fails the test (the suite stays offline).
 */
export function mockGoogleCerts(keys: object[]): MockInstance<typeof fetch> {
	return vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
		const url = input instanceof Request ? input.url : String(input);
		if (url === GOOGLE_CERTS_URL) return Response.json({ keys });
		throw new Error(`unexpected outbound fetch in a test: ${url}`);
	});
}

export interface GoogleClaims {
	sub: string;
	email: string;
	email_verified?: boolean;
	name?: string;
	[claim: string]: unknown;
}

/** An RS256 ID token as Google would issue it for GOOGLE_CLIENT_ID; `overrides` can break it. */
export async function signGoogleIdToken(
	google: FakeGoogle,
	claims: GoogleClaims,
	overrides: { header?: Record<string, unknown>; payload?: Record<string, unknown> } = {},
): Promise<string> {
	const now = Math.floor(Date.now() / 1000);
	const header = { alg: "RS256", typ: "JWT", kid: google.kid, ...overrides.header };
	const payload = {
		iss: "accounts.google.com",
		aud: GOOGLE_CLIENT_ID,
		azp: GOOGLE_CLIENT_ID,
		iat: now,
		exp: now + 3600,
		email_verified: true,
		...claims,
		...overrides.payload,
	};
	const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
	const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", google.privateKey, new TextEncoder().encode(signingInput));
	return `${signingInput}.${b64url(new Uint8Array(signature))}`;
}

function b64url(data: string | Uint8Array): string {
	const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
	let bin = "";
	for (const b of bytes) bin += String.fromCharCode(b);
	return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
