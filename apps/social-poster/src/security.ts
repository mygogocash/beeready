import type { Env } from "./env";

const encoder = new TextEncoder();

export const MEDIA_KEY_RE = /^[\w-]+\.(?:mp4|jpg)$/;
export const META_ID_RE = /^\d+(?:_\d+)?$/;
export const GRAPH_PATH_RE = /^[A-Za-z0-9_]+(?:\/[A-Za-z0-9_]+)*$/;
export const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export const FORBIDDEN_IDS = new Set(["__proto__", "constructor", "prototype"]);

export const SECURITY_HEADERS: Record<string, string> = {
	"x-content-type-options": "nosniff",
	"x-frame-options": "DENY",
	"content-security-policy": "default-src 'none'; frame-ancestors 'none'",
	"x-robots-tag": "noindex, nofollow",
};

export const MEDIA_SECURITY_HEADERS: Record<string, string> = {
	"x-content-type-options": "nosniff",
	"x-frame-options": "DENY",
	"content-security-policy": "default-src 'none'; sandbox",
	"referrer-policy": "no-referrer",
	"x-robots-tag": "noindex, nofollow",
};

/** Raised when R2 optimistic locking detects a concurrent writer. Always aborts the current run. */
export class StateConflictError extends Error {
	constructor(message = "another run changed the state") {
		super(message);
		this.name = "StateConflictError";
	}
}

export function envSecrets(env: Env): readonly (string | undefined)[] {
	return [env.IG_TOKEN, env.FB_TOKEN, env.META_READ_TOKEN, env.STATUS_TOKEN, env.MEDIA_SIGNING_SECRET, env.META_APP_SECRET];
}

/** Scrubs access tokens, proofs, and known secret substrings before logging or persisting error text. */
export function redactError(input: unknown, secrets: readonly (string | undefined)[] = []): string {
	let text = input instanceof Error ? input.message : String(input);
	text = text.replace(/access_token=[^&\s"']+/gi, "access_token=[REDACTED]");
	text = text.replace(/appsecret_proof=[^&\s"']+/gi, "appsecret_proof=[REDACTED]");
	text = text.replace(/(authorization\s*[:=]\s*(?:bearer|oauth)\s+)[^\s"',;]+/gi, "$1[REDACTED]");
	for (const raw of secrets) {
		const secret = raw?.trim();
		if (secret && secret.length >= 6) {
			text = text.split(secret).join("[REDACTED]");
		}
	}
	return text.slice(0, 300);
}

/** Structured JSON logger for Workers Observability. */
export function logEvent(level: "info" | "error", event: string, fields: Record<string, unknown> = {}): void {
	const line = JSON.stringify({ level, event, ...fields });
	if (level === "error") console.error(line);
	else console.log(line);
}

function bytesToHex(bytes: Uint8Array): string {
	let out = "";
	for (const b of bytes) out += b.toString(16).padStart(2, "0");
	return out;
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
	const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
	const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
	return bytesToHex(new Uint8Array(sig));
}

export async function timingSafeEqualStrings(a: string, b: string): Promise<boolean> {
	const [da, db] = await Promise.all([
		crypto.subtle.digest("SHA-256", encoder.encode(a)),
		crypto.subtle.digest("SHA-256", encoder.encode(b)),
	]);
	const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual(x: ArrayBuffer | ArrayBufferView, y: ArrayBuffer | ArrayBufferView): boolean };
	return subtle.timingSafeEqual(da, db);
}

export async function appSecretProof(token: string, appSecret?: string): Promise<string | undefined> {
	const secret = appSecret?.trim();
	if (!secret) return undefined;
	return hmacSha256Hex(secret, token);
}

export function isRateLimitOrAuthError(message: string): boolean {
	return /HTTP (?:429|401)\b|code (?:4|17|32|613|190):|rate limit/i.test(message);
}

export function assertMetaId(id: unknown, label = "Meta ID"): string {
	if (typeof id !== "string" || !META_ID_RE.test(id)) {
		throw new Error(`invalid ${label}`);
	}
	return id;
}

export function assertGraphPath(path: string): string {
	if (!GRAPH_PATH_RE.test(path) || path.includes("..")) {
		throw new Error("invalid Graph API path");
	}
	return path;
}

export function validateUploadUrl(uploadUrl: string): URL {
	let parsed: URL;
	try {
		parsed = new URL(uploadUrl);
	} catch {
		throw new Error("invalid Facebook upload URL");
	}
	if (parsed.protocol !== "https:") throw new Error("Facebook upload URL must use https");
	if (parsed.hostname !== "rupload.facebook.com") throw new Error("Facebook upload URL host is not allowed");
	if (parsed.username || parsed.password) throw new Error("Facebook upload URL must not include credentials");
	if (parsed.port !== "") throw new Error("Facebook upload URL must not use a custom port");
	return parsed;
}

const DEFAULT_MEDIA_TTL_SECONDS = 7200;

export async function signMediaUrl(
	baseUrl: string,
	key: string,
	secret?: string,
	nowMs = Date.now(),
	ttlSeconds = DEFAULT_MEDIA_TTL_SECONDS,
): Promise<string> {
	let cleanBase = baseUrl;
	while (cleanBase.endsWith("/")) cleanBase = cleanBase.slice(0, -1);
	const base = `${cleanBase}/media/${key}`;
	const trimmed = secret?.trim();
	if (!trimmed) return base;
	const exp = Math.floor(nowMs / 1000) + ttlSeconds;
	const sig = await hmacSha256Hex(trimmed, `${key}:${exp}`);
	return `${base}?exp=${exp}&sig=${sig}`;
}

export async function verifyMediaSignature(
	key: string,
	expParam: string | null,
	sigParam: string | null,
	secret: string,
	nowMs = Date.now(),
): Promise<boolean> {
	if (!expParam || !sigParam) return false;
	if (!/^\d+$/.test(expParam) || !/^[0-9a-f]{64}$/i.test(sigParam)) return false;
	const exp = Number(expParam);
	if (!Number.isSafeInteger(exp) || exp < Math.floor(nowMs / 1000)) return false;
	const expected = await hmacSha256Hex(secret.trim(), `${key}:${expParam}`);
	return timingSafeEqualStrings(expected, sigParam.toLowerCase());
}

export function withHeaders(headers: Record<string, string>, extra: Record<string, string> = {}): Headers {
	return new Headers({ ...headers, ...extra });
}
