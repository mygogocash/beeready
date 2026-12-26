import type { Env } from "./env";
import { refreshToken } from "./instagram";

/**
 * Instagram tokens last 60 days and can be refreshed once they are a day old. IG_TOKEN is the first
 * token; the refreshed ones are kept in R2, encrypted with a key made from IG_TOKEN. A new IG_TOKEN
 * cannot open the old record, so setting a new secret always starts over from it.
 */
const TOKEN_KEY = "token.json";
const REFRESH_EVERY_MS = 7 * 86_400_000;

interface TokenRecord {
	iv: string;
	data: string;
	refreshedAt: number;
	expiresAt: number | null;
}

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function keyFrom(seed: string): Promise<CryptoKey> {
	const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`beeready-social:${seed}`));
	return crypto.subtle.importKey("raw", hash, "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function save(env: Env, key: CryptoKey, token: string, refreshedAt: number, expiresAt: number | null) {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(token));
	const record: TokenRecord = { iv: b64(iv), data: b64(new Uint8Array(data)), refreshedAt, expiresAt };
	await env.SOCIAL.put(TOKEN_KEY, JSON.stringify(record));
}

export async function currentToken(env: Env, now: number): Promise<{ token: string; expiresAt: number | null } | null> {
	const seed = env.IG_TOKEN?.trim();
	if (!seed) return null;
	const key = await keyFrom(seed);
	const record = await (await env.SOCIAL.get(TOKEN_KEY))?.json<TokenRecord>();
	let token: string | null = null;
	if (record) {
		token = await crypto.subtle
			.decrypt({ name: "AES-GCM", iv: unb64(record.iv) }, key, unb64(record.data))
			.then((d) => new TextDecoder().decode(d))
			.catch(() => null);
	}
	if (!record || token === null) {
		await save(env, key, seed, now, null);
		return { token: seed, expiresAt: null };
	}
	if (now - record.refreshedAt < REFRESH_EVERY_MS) return { token, expiresAt: record.expiresAt };
	try {
		const next = await refreshToken(token);
		const expiresAt = now + next.expiresInSeconds * 1000;
		await save(env, key, next.token, now, expiresAt);
		return { token: next.token, expiresAt };
	} catch (error) {
		// The current token still works for weeks: keep posting and try again on the next run.
		console.error("token refresh failed", String(error));
		return { token, expiresAt: record.expiresAt };
	}
}
