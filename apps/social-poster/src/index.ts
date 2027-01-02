import type { Env } from "./env";
import { readState, tick } from "./poster";
import {
	envSecrets,
	MEDIA_KEY_RE,
	MEDIA_SECURITY_HEADERS,
	redactError,
	SECURITY_HEADERS,
	timingSafeEqualStrings,
	verifyMediaSignature,
	withHeaders,
} from "./security";

function matchesIfRange(ifRange: string, object: R2Object): boolean {
	const value = ifRange.trim();
	if (!value) return true;
	if (value.startsWith("W/")) return false;
	if (value.startsWith("\"") || value.endsWith("\"")) {
		return value === object.httpEtag;
	}
	const parsed = Date.parse(value);
	if (!Number.isFinite(parsed)) return false;
	const uploadedSec = Math.floor(object.uploaded.getTime() / 1000) * 1000;
	return parsed >= uploadedSec;
}

function isNotModified(reqHeaders: Headers, object: R2Object): boolean {
	const inm = reqHeaders.get("if-none-match");
	if (inm) {
		if (inm.trim() === "*") return true;
		const normalize = (tag: string) => tag.trim().replace(/^W\//, "");
		const etag = normalize(object.httpEtag);
		return inm.split(",").some((t) => normalize(t) === etag);
	}
	const ims = reqHeaders.get("if-modified-since");
	if (ims) {
		const parsed = Date.parse(ims);
		if (Number.isFinite(parsed)) {
			const uploadedSec = Math.floor(object.uploaded.getTime() / 1000) * 1000;
			return uploadedSec <= parsed;
		}
	}
	return false;
}

function isRangeError(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	return /10039|range not satisfiable|offset out of bounds|invalid range/i.test(message);
}

function isUnsatisfiableByteRange(rangeHeader: string | null, size: number): boolean {
	if (!rangeHeader) return false;
	const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
	if (!match) return false;
	const [, startRaw, endRaw] = match;
	if (!startRaw && !endRaw) return true;
	if (size <= 0) return true;
	if (!startRaw) {
		return Number(endRaw) <= 0;
	}
	const start = Number(startRaw);
	if (start >= size) return true;
	if (endRaw && Number(endRaw) < start) return true;
	return false;
}

/** Videos and covers for Instagram's downloader. The keys are random, and nothing lists them. */
async function media(request: Request, env: Env, key: string): Promise<Response> {
	const signingSecret = env.MEDIA_SIGNING_SECRET?.trim();
	if (signingSecret) {
		const url = new URL(request.url);
		const ok = await verifyMediaSignature(key, url.searchParams.get("exp"), url.searchParams.get("sig"), signingSecret);
		if (!ok) {
			return new Response("Forbidden", {
				status: 403,
				headers: withHeaders(MEDIA_SECURITY_HEADERS, { "cache-control": "no-store" }),
			});
		}
	}

	const r2Key = `media/${key}`;
	const head = request.method === "HEAD";
	const hasRange = request.headers.has("range");
	const ifRange = request.headers.get("if-range");
	let useRange = !head && hasRange;

	if (useRange && ifRange) {
		const meta = await env.SOCIAL.head(r2Key);
		if (!meta) {
			return new Response("Not found", {
				status: 404,
				headers: withHeaders(MEDIA_SECURITY_HEADERS, { "cache-control": "no-store" }),
			});
		}
		if (!matchesIfRange(ifRange, meta)) useRange = false;
	}

	let object: R2Object | R2ObjectBody | null;
	try {
		object = head
			? await env.SOCIAL.head(r2Key)
			: await env.SOCIAL.get(r2Key, {
					...(useRange ? { range: request.headers } : {}),
					onlyIf: request.headers,
				});
	} catch (error) {
		if (isRangeError(error)) {
			const meta = await env.SOCIAL.head(r2Key).catch(() => null);
			return new Response("Range Not Satisfiable", {
				status: 416,
				headers: withHeaders(MEDIA_SECURITY_HEADERS, {
					"cache-control": "no-store",
					...(meta ? { "content-range": `bytes */${meta.size}` } : {}),
				}),
			});
		}
		throw error;
	}

	if (!object) {
		return new Response("Not found", {
			status: 404,
			headers: withHeaders(MEDIA_SECURITY_HEADERS, { "cache-control": "no-store" }),
		});
	}

	const headers = withHeaders(MEDIA_SECURITY_HEADERS, {
		"accept-ranges": "bytes",
		"cache-control": signingSecret ? "private, max-age=3600" : "public, max-age=3600",
		"content-type": key.endsWith(".mp4") ? "video/mp4" : "image/jpeg",
		etag: object.httpEtag,
		"last-modified": object.uploaded.toUTCString(),
	});

	if ((!head && !("body" in object)) || (head && isNotModified(request.headers, object))) {
		return new Response(null, { status: 304, headers });
	}

	if (useRange && isUnsatisfiableByteRange(request.headers.get("range"), object.size)) {
		if ("body" in object) await (object as R2ObjectBody).body?.cancel();
		return new Response("Range Not Satisfiable", {
			status: 416,
			headers: withHeaders(MEDIA_SECURITY_HEADERS, {
				"cache-control": "no-store",
				"content-range": `bytes */${object.size}`,
			}),
		});
	}

	const range = object.range as { offset?: number; length?: number; suffix?: number } | undefined;
	let offset = 0;
	let length = object.size;
	if (range) {
		if ("suffix" in range && typeof range.suffix === "number") {
			const suffix = Math.min(Math.max(0, range.suffix), object.size);
			offset = object.size - suffix;
			length = suffix;
		} else {
			offset = range.offset ?? 0;
			length = range.length ?? Math.max(0, object.size - offset);
		}
	}

	if (useRange && (length <= 0 || offset < 0 || offset >= object.size)) {
		if ("body" in object) await (object as R2ObjectBody).body?.cancel();
		return new Response("Range Not Satisfiable", {
			status: 416,
			headers: withHeaders(MEDIA_SECURITY_HEADERS, {
				"cache-control": "no-store",
				"content-range": `bytes */${object.size}`,
			}),
		});
	}

	const partial = useRange && (offset > 0 || length < object.size);
	headers.set("content-length", String(length));
	if (partial) headers.set("content-range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
	return new Response("body" in object ? (object as R2ObjectBody).body : null, { status: partial ? 206 : 200, headers });
}

/** What happened to each reel, for the daily check. Protected by STATUS_TOKEN; allowlisted fields only. */
async function status(request: Request, env: Env): Promise<Response> {
	const expected = env.STATUS_TOKEN?.trim();
	if (!expected) {
		return new Response("Not found", {
			status: 404,
			headers: withHeaders(SECURITY_HEADERS, { "cache-control": "no-store" }),
		});
	}
	const authHeader = request.headers.get("authorization") ?? "";
	const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
	if (!match || !(await timingSafeEqualStrings(match[1], expected))) {
		return new Response("Unauthorized", {
			status: 401,
			headers: withHeaders(SECURITY_HEADERS, {
				"cache-control": "no-store",
				"www-authenticate": 'Bearer realm="status"',
			}),
		});
	}

	const state = await readState(env);
	const secrets = envSecrets(env);
	const fb = state.fb;

	return Response.json(
		{
			connected: Boolean(env.IG_TOKEN),
			numbers: {
				connected: Boolean(env.META_READ_TOKEN),
				...(state.insights
					? {
							at: state.insights.at,
							ok: state.insights.ok,
							problems: state.insights.problems.map((p) => redactError(p, secrets)),
						}
					: {}),
			},
			instagramCheck: state.igHealth
				? {
						at: state.igHealth.at,
						ok: state.igHealth.ok,
						...(state.igHealth.message ? { message: redactError(state.igHealth.message, secrets) } : {}),
					}
				: null,
			facebook: {
				connected: Boolean(env.FB_TOKEN),
				...(fb?.page ? { page: fb.page } : {}),
				...(fb?.checkedAt ? { checkedAt: fb.checkedAt } : {}),
				...(fb?.scheduled
					? {
							scheduled: fb.scheduled.map((p) => ({
								at: p.at,
								pictures: p.pictures,
								kind: p.kind,
								mine: p.mine,
								pairLine: p.pairLine,
							})),
						}
					: {}),
				...(fb?.pausedUntil ? { pausedUntil: fb.pausedUntil } : {}),
				...(fb?.selfTest
					? {
							selfTest: {
								...(fb.selfTest.v !== undefined ? { v: fb.selfTest.v } : {}),
								attempts: fb.selfTest.attempts,
								...(fb.selfTest.result ? { result: fb.selfTest.result } : {}),
								...(fb.selfTest.message ? { message: redactError(fb.selfTest.message, secrets) } : {}),
							},
						}
					: {}),
				...(fb?.reelTest
					? {
							reelTest: {
								attempts: fb.reelTest.attempts,
								...(fb.reelTest.result ? { result: fb.reelTest.result } : {}),
								...(fb.reelTest.cover ? { cover: fb.reelTest.cover } : {}),
								...(fb.reelTest.message ? { message: redactError(fb.reelTest.message, secrets) } : {}),
							},
						}
					: {}),
				...(fb?.lastError
					? {
							lastError: {
								at: fb.lastError.at,
								message: redactError(fb.lastError.message, secrets),
							},
						}
					: {}),
			},
			// Look here right after each posting time: anything that is not published, scheduled or still waiting.
			attention: Object.entries(state.reels)
				.filter(([, s]) => s.result === "failed" || s.result === "missed" || (s.error && !s.result))
				.map(([id, s]) => ({
					id,
					result: s.result ?? "trying",
					reason: s.error ? redactError(s.error, secrets) : null,
				})),
			lastRun: state.lastRun ?? null,
			lastError: state.lastError
				? {
						at: state.lastError.at,
						message: redactError(state.lastError.message, secrets),
					}
				: null,
			reels: Object.fromEntries(
				Object.entries(state.reels).map(([id, s]) => [
					id,
					{
						result: s.result ?? null,
						test: s.test?.result ?? null,
						permalink: s.permalink ?? null,
						captionOk: s.captionOk ?? null,
						...(s.error ? { reason: redactError(s.error, secrets) } : {}),
					},
				]),
			),
		},
		{ headers: withHeaders(SECURITY_HEADERS, { "cache-control": "no-store" }) },
	);
}

export default {
	async fetch(request, env) {
		if (request.method !== "GET" && request.method !== "HEAD") {
			return new Response("Method not allowed", { status: 405, headers: SECURITY_HEADERS });
		}
		const { pathname } = new URL(request.url);
		if (pathname === "/status") return status(request, env);
		const rawKey = pathname.startsWith("/media/") ? pathname.slice("/media/".length) : null;
		return rawKey && MEDIA_KEY_RE.test(rawKey)
			? media(request, env, rawKey)
			: new Response("Not found", { status: 404, headers: SECURITY_HEADERS });
	},
	async scheduled(controller, env) {
		await tick(env, controller.scheduledTime);
	},
} satisfies ExportedHandler<Env>;
