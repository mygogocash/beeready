import { env as testEnv } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import cloudflareConfig from "../cloudflare.config";
import type { Env } from "../src/env";
import { findPage, listScheduled, uploadReelFile } from "../src/facebook";
import worker from "../src/index";
import { insightsStep } from "../src/insights";
import { parseSchedule, type Pictures, readState, type Reel, StateConflictError, tick } from "../src/poster";
import { hmacSha256Hex, redactError, signMediaUrl } from "../src/security";

const STATUS_SECRET = "status-test-secret";
const env: Env = {
	...(testEnv as unknown as Env),
	IG_TOKEN: "seed-token",
	FB_PAGE_NAME: "BeeReady",
	STATUS_TOKEN: STATUS_SECRET,
};
const AT = Date.parse("2026-12-29T19:00:00+07:00");
const MIN = 60_000;
const DAY = 86_400_000;
const reel: Reel = {
	id: "2026-12-29",
	at: "2026-12-29T19:00:00+07:00",
	video: "k3y-2026-12-29.mp4",
	cover: "k3y-2026-12-29.jpg",
	caption: "คำถามวันนี้ 🐝\n#ครูผู้ช่วย",
};

/** A small stand-in for Instagram: containers finish at once unless a test says otherwise. */
const ig = {
	username: "beeready.ing",
	status: "FINISHED",
	publishFails: false,
	/** A media key Instagram refuses to take. */
	refuse: "",
	accountCalls: 0,
	created: [] as Record<string, string>[],
	published: [] as string[],
	/** Captured outbound requests for security assertions. */
	requests: [] as { url: string; method: string; auth: string | null; body: string; redirect?: RequestInit["redirect"] }[],
	/** What the account's newest-posts list answers. */
	newest: [] as Record<string, string>[],
};

beforeEach(async () => {
	Object.assign(ig, {
		username: "beeready.ing",
		status: "FINISHED",
		publishFails: false,
		refuse: "",
		accountCalls: 0,
		created: [],
		published: [],
		requests: [],
		newest: [],
	});
	for (const o of (await env.SOCIAL.list()).objects) await env.SOCIAL.delete(o.key);
	await env.SOCIAL.put("schedule.json", JSON.stringify([reel]));
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const url = new URL(String(input));
		const rawBody = init?.body ? String(init.body) : "";
		const body = new URLSearchParams(rawBody);
		const headers = new Headers(init?.headers);
		ig.requests.push({
			url: url.toString(),
			method: init?.method ?? "GET",
			auth: headers.get("authorization"),
			body: rawBody,
			redirect: init?.redirect,
		});
		const path = url.pathname;
		if (path.endsWith("/me/assigned_instagram_accounts")) {
			ig.accountCalls++;
			return Response.json({ data: [{ id: "11", username: "other" }, { id: "99", username: ig.username }] });
		}
		if (path.endsWith("/99/media") && init?.method !== "POST") return Response.json({ data: ig.newest });
		if (path.endsWith("/99/media")) {
			if (ig.refuse && body.get("video_url")?.includes(ig.refuse)) {
				return Response.json({ error: { code: 9004, message: "refused" } }, { status: 400 });
			}
			ig.created.push(Object.fromEntries(body));
			return Response.json({ id: String(1000 + ig.created.length) });
		}
		if (path.endsWith("/99/media_publish")) {
			ig.published.push(body.get("creation_id")!);
			if (ig.publishFails) return Response.json({ error: { code: 2, message: "try later" } }, { status: 500 });
			return Response.json({ id: "2001" });
		}
		if (path.endsWith("/2001")) return Response.json({ permalink: "https://www.instagram.com/reel/x/", caption: reel.caption });
		return Response.json({ status_code: ig.status });
	});
});
afterEach(() => vi.restoreAllMocks());

const stateOf = async () => (await readState(env)).reels[reel.id];

describe("posting", () => {
	it("uploads before the time, posts once at the time and reads it back", async () => {
		await tick(env, AT - 15 * MIN);
		await tick(env, AT - 10 * MIN);
		expect(ig.created).toHaveLength(1);
		expect(ig.created[0]).toMatchObject({
			media_type: "REELS",
			video_url: "https://poster.test/media/k3y-2026-12-29.mp4",
			caption: reel.caption,
			is_ai_generated: "true",
		});
		expect(ig.published).toEqual([]);
		await tick(env, AT);
		await tick(env, AT + 5 * MIN);
		expect(ig.published).toEqual(["1001"]);
		expect(await stateOf()).toMatchObject({ result: "published", captionOk: true, permalink: "https://www.instagram.com/reel/x/" });
		for (const req of ig.requests) {
			expect(req.url).not.toContain("access_token=");
			expect(req.body).not.toContain("access_token=");
			expect(req.auth).toBe("Bearer seed-token");
			expect(req.redirect).toBe("manual");
		}
	});

	it("does nothing without a token, and marks a reel missed after two hours", async () => {
		await tick({ ...env, IG_TOKEN: undefined }, AT);
		expect(ig.created).toHaveLength(0);
		await tick(env, AT + 121 * MIN);
		expect(ig.created).toHaveLength(0);
		expect((await stateOf())?.result).toBe("missed");
	});

	it("never posts to another account and reuses accountId for igHealth", async () => {
		ig.username = "gogocash";
		await tick(env, AT - 15 * MIN);
		expect(ig.accountCalls).toBe(1);
		await tick(env, AT);
		expect(ig.created).toHaveLength(0);
		const state = await readState(env);
		expect(state.lastError?.message).toContain("no access to the Instagram account beeready.ing");
		expect(state.igHealth).toMatchObject({ ok: false });
	});

	it("reuses accountId on success when igHealth is due", async () => {
		await tick(env, AT - 15 * MIN);
		expect(ig.accountCalls).toBe(1);
		expect((await readState(env)).igHealth).toMatchObject({ ok: true });
	});

	it("backs off for 30 minutes on IG HTTP 429 or 401", async () => {
		let code = 429;
		vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
			ig.accountCalls++;
			return Response.json({ error: { code: 4, message: "rate limited" } }, { status: code });
		});
		await tick(env, AT - 15 * MIN);
		expect(ig.accountCalls).toBe(1);
		const paused = (await readState(env)).igPausedUntil;
		expect(paused).toBe(new Date(AT - 15 * MIN + 30 * MIN).toISOString());

		await tick(env, AT - 10 * MIN);
		expect(ig.accountCalls).toBe(1);

		code = 401;
		await tick(env, AT + 20 * MIN);
		expect(ig.accountCalls).toBe(2);
		expect((await readState(env)).igPausedUntil).toBe(new Date(AT + 20 * MIN + 30 * MIN).toISOString());
	});

	it("retries a failed publish with the same upload only", async () => {
		await tick(env, AT - 15 * MIN);
		ig.publishFails = true;
		await tick(env, AT);
		expect((await stateOf())?.result).toBeUndefined();
		ig.publishFails = false;
		await tick(env, AT + 5 * MIN);
		expect(ig.published).toEqual(["1001", "1001"]);
		expect(ig.created).toHaveLength(1);
		expect((await stateOf())?.result).toBe("published");
	});

	it("does not post again when Instagram published but the answer was lost", async () => {
		await tick(env, AT - 15 * MIN);
		ig.publishFails = true;
		await tick(env, AT);
		ig.status = "PUBLISHED";
		await tick(env, AT + 5 * MIN);
		expect(ig.published).toHaveLength(1);
		expect((await stateOf())?.result).toBe("published");
	});

	it("uploads again after an upload error, but never after a publish call", async () => {
		await tick(env, AT - 20 * MIN);
		ig.status = "ERROR";
		await tick(env, AT - 15 * MIN);
		ig.status = "FINISHED";
		await tick(env, AT - 10 * MIN);
		expect(ig.created).toHaveLength(2);
		ig.publishFails = true;
		await tick(env, AT);
		ig.status = "EXPIRED";
		await tick(env, AT + 5 * MIN);
		await tick(env, AT + 10 * MIN);
		expect(ig.created).toHaveLength(2);
		expect((await stateOf())?.result).toBe("failed");
		expect((await stateOf())?.error).toContain("publish had started");
		const res = await worker.fetch(
			new Request("https://poster.test/status", { headers: { authorization: `Bearer ${STATUS_SECRET}` } }) as never,
			env,
		);
		const shown = (await res.json()) as { attention: { id: string; result: string }[] };
		expect(shown.attention).toEqual([expect.objectContaining({ id: reel.id, result: "failed" })]);
	});

	it("stops with StateConflictError when another run changed the state meanwhile", async () => {
		await tick(env, AT - 15 * MIN);
		const real = env.SOCIAL;
		let opened = false;
		const raced = new Proxy(real, {
			get(target, name) {
				if (name !== "get") return Reflect.get(target, name).bind(target);
				return async (key: string) => {
					const object = await target.get(key);
					if (key === "state.json" && !opened) {
						opened = true;
						await target.put("state.json", JSON.stringify({ ...(await readState(env)), lastRun: "other" }));
					}
					return object;
				};
			},
		});
		const err = await tick({ ...env, SOCIAL: raced, META_READ_TOKEN: "read-seed" }, AT).catch((e: unknown) => e);
		expect(err).toBeInstanceOf(StateConflictError);
		expect(ig.published).toEqual([]);
	});

	it("uses etagDoesNotMatch:* on initial state write and skips idle PUTs via saveIfDirty", async () => {
		await env.SOCIAL.put("schedule.json", JSON.stringify([]));
		const putCalls: { key: string; options: R2PutOptions | undefined }[] = [];
		const real = env.SOCIAL;
		const spyBucket = new Proxy(real, {
			get(target, name) {
				if (name === "put") {
					return async (key: string, value: unknown, options?: R2PutOptions) => {
						putCalls.push({ key, options });
						return target.put(key, value as string, options);
					};
				}
				const val = Reflect.get(target, name);
				return typeof val === "function" ? val.bind(target) : val;
			},
		});
		const idleEnv = { ...env, SOCIAL: spyBucket };
		await tick(idleEnv, AT);
		expect(putCalls).toHaveLength(1);
		expect(putCalls[0].key).toBe("state.json");
		expect(putCalls[0].options).toEqual({ onlyIf: { etagDoesNotMatch: "*" } });

		// Exact same timestamp with no state changes -> 0 PUTs.
		await tick(idleEnv, AT);
		expect(putCalls).toHaveLength(1);
	});

	it("tests a future file without publishing it", async () => {
		await tick(env, AT - 2 * DAY);
		await tick(env, AT - 2 * DAY + 5 * MIN);
		await tick(env, AT - 2 * DAY + 10 * MIN);
		expect(ig.created).toHaveLength(1);
		expect(ig.published).toEqual([]);
		expect((await stateOf())?.test?.result).toBe("ok");
	});

	it("emits structured JSON error logs and redacts tokens", async () => {
		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
			Response.json({ error: { code: 100, message: "bad https://x/?access_token=abc&foo=1 seed-token" } }, { status: 400 }),
		);
		await tick(env, AT - 15 * MIN);
		expect(errSpy).toHaveBeenCalled();
		const line = String(errSpy.mock.calls[0][0]);
		const parsed = JSON.parse(line) as { level: string; event: string; error: string };
		expect(parsed.level).toBe("error");
		expect(parsed.event).toBe("ig_error");
		expect(parsed.error).not.toContain("abc");
		expect(parsed.error).not.toContain("seed-token");
		expect(parsed.error).toContain("access_token=[REDACTED]");
	});
});

describe("two pictures in one post", () => {
	const trick: Pictures = {
		id: "2026-12-29-trick",
		at: "2026-12-29T20:00:00+07:00",
		images: ["k3y-trick-1.jpg", "k3y-trick-2.jpg"],
		caption: reel.caption,
	};
	const TRICK_AT = Date.parse(trick.at);
	const trickState = async () => (await readState(env)).reels[trick.id];
	beforeEach(() => env.SOCIAL.put("schedule.json", JSON.stringify([trick])));

	it("uploads the pictures, joins them in order, and posts once at the time", async () => {
		await tick(env, TRICK_AT - 20 * MIN);
		expect(ig.created.map((c) => [c.image_url, c.is_carousel_item, c.caption])).toEqual([
			["https://poster.test/media/k3y-trick-1.jpg", "true", undefined],
			["https://poster.test/media/k3y-trick-2.jpg", "true", undefined],
		]);
		await tick(env, TRICK_AT - 15 * MIN);
		expect(ig.created[2]).toMatchObject({ media_type: "CAROUSEL", children: "1001,1002", caption: trick.caption });
		await tick(env, TRICK_AT - 10 * MIN);
		expect(ig.published).toEqual([]);
		await tick(env, TRICK_AT);
		await tick(env, TRICK_AT + 5 * MIN);
		expect(ig.created).toHaveLength(3);
		expect(ig.published).toEqual(["1003"]);
		expect(await trickState()).toMatchObject({ result: "published", captionOk: true });
	});

	it("waits for unfinished pictures and starts over after a refused one", async () => {
		await tick(env, TRICK_AT - 20 * MIN);
		ig.status = "IN_PROGRESS";
		await tick(env, TRICK_AT - 15 * MIN);
		expect(ig.created).toHaveLength(2);
		ig.status = "ERROR";
		await tick(env, TRICK_AT - 10 * MIN);
		expect((await readState(env)).lastError?.message).toContain("picture upload ERROR");
		ig.status = "FINISHED";
		await tick(env, TRICK_AT - 5 * MIN);
		await tick(env, TRICK_AT);
		expect(ig.created[4]).toMatchObject({ children: "1003,1004" });
		await tick(env, TRICK_AT + 5 * MIN);
		expect(ig.published).toEqual(["1005"]);
	});

	it("tests a future set without publishing it", async () => {
		for (const minutes of [0, 5, 10, 15]) await tick(env, TRICK_AT - DAY + minutes * MIN);
		expect(ig.created).toHaveLength(3);
		expect(ig.published).toEqual([]);
		expect((await trickState())?.test?.result).toBe("ok");
	});

	it("on a retry, looks first and does not post a pair that is already live; otherwise posts it", async () => {
		await env.SOCIAL.put("state.json", JSON.stringify({ reels: { [trick.id]: { recheck: true } } }));
		ig.newest = [{ permalink: "https://www.instagram.com/p/live/", timestamp: "2026-12-29T20:10:00+07:00", media_type: "CAROUSEL_ALBUM", caption: trick.caption }];
		await tick(env, TRICK_AT - 15 * MIN);
		expect(ig.created).toHaveLength(0);
		expect((await trickState())?.result).toBe("published");
		await env.SOCIAL.put("state.json", JSON.stringify({ reels: { [trick.id]: { recheck: true } } }));
		ig.newest = [{ permalink: "https://www.instagram.com/reel/r/", timestamp: "2026-12-29T19:00:00+07:00", media_type: "VIDEO" }];
		await tick(env, TRICK_AT - 15 * MIN);
		expect(ig.created.length).toBeGreaterThan(0);
		expect((await trickState())?.recheck).toBeUndefined();
	});

	it("does not count another picture post with a different caption as this pair", async () => {
		await env.SOCIAL.put("state.json", JSON.stringify({ reels: { [trick.id]: { recheck: true } } }));
		ig.newest = [{ permalink: "https://www.instagram.com/p/other/", timestamp: "2026-12-29T20:10:00+07:00", media_type: "CAROUSEL_ALBUM", caption: "something else" }];
		await tick(env, TRICK_AT - 15 * MIN);
		expect(ig.created.length).toBeGreaterThan(0);
	});

	it("calls the pair published when Meta shows the container as ERROR after a publish whose answer was lost", async () => {
		await tick(env, TRICK_AT - 20 * MIN);
		await tick(env, TRICK_AT - 15 * MIN);
		ig.publishFails = true;
		await tick(env, TRICK_AT);
		ig.status = "ERROR";
		ig.publishFails = false;
		ig.newest = [{ permalink: "https://www.instagram.com/p/live/", timestamp: "2026-12-29T20:00:30+07:00", media_type: "CAROUSEL_ALBUM", caption: trick.caption }];
		await tick(env, TRICK_AT + 5 * MIN);
		expect((await trickState())?.result).toBe("published");
		expect(ig.published).toHaveLength(1);
	});

	it("still posts when another due entry keeps failing", async () => {
		const broken = { ...reel, id: "broken", at: trick.at, video: "refused.mp4" };
		await env.SOCIAL.put("schedule.json", JSON.stringify([broken, trick]));
		ig.refuse = "refused.mp4";
		for (const minutes of [-20, -15, 0]) await tick(env, TRICK_AT + minutes * MIN);
		expect((await trickState())?.result).toBe("published");
		expect((await readState(env)).reels.broken?.result).toBeUndefined();
	});
});

describe("web", () => {
	const get = (path: string, init?: RequestInit, targetEnv: Env = env) =>
		worker.fetch(new Request(`https://poster.test${path}`, init) as never, targetEnv);

	it("serves media, whole, in ranges/suffix, conditional 304, If-Range, 416, and security headers", async () => {
		await env.SOCIAL.put("media/k3y-a.mp4", "0123456789");
		const full = await get("/media/k3y-a.mp4");
		expect(full.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
		expect(full.headers.get("referrer-policy")).toBe("no-referrer");
		expect(full.headers.get("x-content-type-options")).toBe("nosniff");
		expect(full.headers.get("cache-control")).toBe("public, max-age=3600");
		const etag = full.headers.get("etag")!;
		expect(await full.text()).toBe("0123456789");

		const part = await get("/media/k3y-a.mp4", { headers: { range: "bytes=2-4" } });
		expect([part.status, part.headers.get("content-range"), await part.text()]).toEqual([206, "bytes 2-4/10", "234"]);

		const suffix = await get("/media/k3y-a.mp4", { headers: { range: "bytes=-4" } });
		expect([suffix.status, suffix.headers.get("content-range"), await suffix.text()]).toEqual([206, "bytes 6-9/10", "6789"]);

		const notModified = await get("/media/k3y-a.mp4", { headers: { "if-none-match": etag } });
		expect(notModified.status).toBe(304);

		const ifRangeMatch = await get("/media/k3y-a.mp4", { headers: { range: "bytes=2-4", "if-range": etag } });
		expect([ifRangeMatch.status, await ifRangeMatch.text()]).toEqual([206, "234"]);

		const ifRangeMismatch = await get("/media/k3y-a.mp4", { headers: { range: "bytes=2-4", "if-range": '"stale-etag"' } });
		expect([ifRangeMismatch.status, await ifRangeMismatch.text()]).toEqual([200, "0123456789"]);

		const outOfRange = await get("/media/k3y-a.mp4", { headers: { range: "bytes=50-60" } });
		expect(outOfRange.status).toBe(416);

		// Explicit R2 10039 range error -> 416.
		const errBucket = new Proxy(env.SOCIAL, {
			get(target, name) {
				if (name === "get") return async () => { throw new Error("The requested range is not satisfiable (10039)"); };
				const val = Reflect.get(target, name);
				return typeof val === "function" ? val.bind(target) : val;
			},
		});
		const r2RangeErr = await get("/media/k3y-a.mp4", { headers: { range: "bytes=20-30" } }, { ...env, SOCIAL: errBucket });
		expect([r2RangeErr.status, r2RangeErr.headers.get("content-range")]).toEqual([416, "bytes */10"]);

		const head = await get("/media/k3y-a.mp4", { method: "HEAD" });
		expect([head.status, head.headers.get("content-length")]).toEqual([200, "10"]);
		for (const path of ["/schedule.json", "/media/schedule.json", "/media/../state.json", "/media/none.mp4", "/"]) {
			expect((await get(path)).status).toBe(404);
		}
	});

	it("enforces optional HMAC-SHA-256 expiring URL signatures when MEDIA_SIGNING_SECRET is set", async () => {
		await env.SOCIAL.put("media/k3y-s.mp4", "video-bytes");
		const signedEnv: Env = { ...env, MEDIA_SIGNING_SECRET: "media-secret-123" };
		expect((await get("/media/k3y-s.mp4", undefined, signedEnv)).status).toBe(403);

		const nowMs = Date.now();
		const validUrl = new URL(await signMediaUrl("https://poster.test", "k3y-s.mp4", signedEnv.MEDIA_SIGNING_SECRET, nowMs, 300));
		const ok = await get(`${validUrl.pathname}${validUrl.search}`, undefined, signedEnv);
		expect(ok.status).toBe(200);
		expect(ok.headers.get("cache-control")).toBe("private, max-age=3600");

		const expiredUrl = new URL(await signMediaUrl("https://poster.test", "k3y-s.mp4", signedEnv.MEDIA_SIGNING_SECRET, nowMs - 600_000, 60));
		expect((await get(`${expiredUrl.pathname}${expiredUrl.search}`, undefined, signedEnv)).status).toBe(403);

		expect((await get(`${validUrl.pathname}?exp=${validUrl.searchParams.get("exp")}&sig=${"0".repeat(64)}`, undefined, signedEnv)).status).toBe(403);
	});

	it("locks down /status with STATUS_TOKEN, sets security headers, and allowlists fields", async () => {
		// Unset STATUS_TOKEN fails closed with 404.
		const unset = await get("/status", undefined, { ...env, STATUS_TOKEN: undefined });
		expect(unset.status).toBe(404);
		expect(unset.headers.get("x-frame-options")).toBe("DENY");

		// Missing or wrong token returns 401.
		expect((await get("/status")).status).toBe(401);
		expect((await get("/status", { headers: { authorization: "Bearer wrong-token" } })).status).toBe(401);

		await tick(env, AT - 15 * MIN);
		await tick(env, AT);
		const existing = await readState(env);
		await env.SOCIAL.put(
			"state.json",
			JSON.stringify({
				...existing,
				fb: {
					page: "BeeReady",
					secretLeak: "should-not-appear",
					selfTest: { v: 2, attempts: 1, result: "failed", message: "bad access_token=tok123", leftover: ["5_999"] },
					reelTest: {
						attempts: 1,
						step: { fbVideo: "5001", fbUploadUrl: "https://rupload.facebook.com/secret-upload" },
						leftover: "5001",
						message: "err fb-token",
					},
				},
			}),
		);

		const res = await get("/status", { headers: { authorization: `Bearer ${STATUS_SECRET}` } });
		expect(res.status).toBe(200);
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
		expect(res.headers.get("x-frame-options")).toBe("DENY");
		expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; frame-ancestors 'none'");
		expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
		expect(res.headers.get("cache-control")).toBe("no-store");

		const text = await res.text();
		expect(JSON.parse(text)).toMatchObject({ connected: true, reels: { [reel.id]: { result: "published" } } });
		expect(text).not.toMatch(/k3y|seed-token|คำถาม|secretLeak|fbUploadUrl|secret-upload|leftover|5_999|tok123/);
	});
});

describe("facebook", () => {
	const NOW = Date.parse("2026-12-28T20:00:00+07:00");
	const trick: Pictures = {
		id: "2027-01-05-trick-fb",
		at: "2027-01-05T20:00:00+07:00",
		images: ["k3y-trick-1.jpg", "k3y-trick-2.jpg"],
		caption: "คำถามวันนี้ 🐝",
		target: "facebook",
	};
	const fbEnv: Env = { ...env, IG_TOKEN: undefined, FB_TOKEN: "fb-seed", FB_PAGE_NAME: "BeeReady" };
	const fb = {
		calls: [] as string[],
		requests: [] as { url: string; method: string; auth: string | null; body: string; redirect?: RequestInit["redirect"] }[],
		scheduled: [] as { id: string; message?: string; scheduled_publish_time: number }[],
		deleted: [] as string[],
		deleteFails: false,
		uploadError: false,
		failCaption: "",
		reel: [] as string[],
		nextId: 100,
	};

	beforeEach(async () => {
		Object.assign(fb, {
			calls: [],
			requests: [],
			scheduled: [],
			deleted: [],
			deleteFails: false,
			uploadError: false,
			failCaption: "",
			reel: [],
			nextId: 100,
		});
		await env.SOCIAL.put("schedule.json", JSON.stringify([trick]));
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = new URL(String(input));
			const isForm = init?.body instanceof FormData;
			const rawBody = init?.body && !isForm ? String(init.body) : "";
			const body = new URLSearchParams(rawBody);
			const headers = new Headers(init?.headers);
			const method = init?.method ?? "GET";
			fb.calls.push(`${method} ${url.pathname}`);
			fb.requests.push({
				url: url.toString(),
				method,
				auth: headers.get("authorization"),
				body: isForm ? "[FormData]" : rawBody,
				redirect: init?.redirect,
			});
			if (url.pathname.endsWith("/me/accounts")) {
				return Response.json({
					data: [
						{ id: "7", name: "Other page", access_token: "other-tok" },
						{ id: "5", name: "BeeReady ครู", access_token: "page-token" },
					],
				});
			}
			if (url.pathname.endsWith("/5/scheduled_posts")) return Response.json({ data: fb.scheduled });
			if (url.pathname.endsWith("/5/photos")) return Response.json({ id: String(3000 + fb.nextId++) });
			if (url.pathname.endsWith("/5/feed")) {
				if (fb.failCaption && body.get("message") === fb.failCaption) {
					return Response.json({ error: { code: 100, message: "bad post" } }, { status: 400 });
				}
				const id = `5_${4000 + fb.nextId++}`;
				fb.scheduled.push({ id, message: body.get("message") ?? "", scheduled_publish_time: Number(body.get("scheduled_publish_time")) });
				return Response.json({ id });
			}
			if (url.pathname.endsWith("/5/video_reels")) {
				fb.reel.push(`${body.get("upload_phase")}:${body.get("video_state") ?? ""}:${body.get("description") ?? ""}`);
				return Response.json(
					body.get("upload_phase") === "start"
						? { video_id: String(5000 + fb.nextId++), upload_url: "https://rupload.facebook.com/up" }
						: { success: true },
				);
			}
			if (url.hostname === "rupload.facebook.com") {
				fb.reel.push(`upload:${headers.get("file_url")}`);
				return Response.json({ success: true });
			}
			if (url.pathname.endsWith("/thumbnails")) {
				fb.reel.push("cover");
				return Response.json({ success: true });
			}
			if (method === "GET" && /\/\d+$/.test(url.pathname)) {
				return Response.json({ status: { uploading_phase: { status: fb.uploadError ? "error" : "complete" } } });
			}
			if (method === "DELETE") {
				fb.reel.push("delete");
				if (fb.deleteFails) return Response.json({ error: { code: 200, message: "no permission" } }, { status: 403 });
				fb.deleted.push(url.pathname.slice(1).replace(/^v27\.0\//, ""));
				return Response.json({ success: true });
			}
			return Response.json({ error: { code: 1, message: "unexpected" } }, { status: 400 });
		});
	});

	it("proves the key once with a far-off test post it deletes, schedules the pair, and keeps tokens out of URLs", async () => {
		await tick(fbEnv, NOW);
		const state = await readState(fbEnv);
		expect(state.fb?.selfTest).toMatchObject({ result: "ok" });
		expect(fb.deleted).toHaveLength(2);
		expect(state.reels[trick.id]).toMatchObject({ result: "scheduled", fbStartedAt: new Date(NOW).toISOString() });
		expect(fb.scheduled.filter((p) => p.message === trick.caption)).toHaveLength(1);
		for (const req of fb.requests) {
			expect(req.url).not.toContain("access_token=");
			expect(req.body).not.toContain("access_token=");
			expect(req.redirect).toBe("manual");
		}
		await tick(fbEnv, NOW + 5 * MIN);
		expect(fb.scheduled.filter((p) => p.message === trick.caption)).toHaveLength(1);
	});

	it("reads schedule.json only once per tick and caps FB pictures to 3 per run", async () => {
		const pics = Array.from({ length: 4 }, (_, i): Pictures => ({
			id: `2027-01-0${i + 5}-pic`,
			at: `2027-01-0${i + 5}T20:00:00+07:00`,
			images: [`k3y-p-${i + 1}.jpg`],
			caption: `pic ${i + 1}`,
			target: "facebook",
		}));
		let scheduleReads = 0;
		await env.SOCIAL.put("schedule.json", JSON.stringify([...pics, { ...reel, id: "sample-reel" }]));
		await env.SOCIAL.put("media/k3y-2026-12-29.jpg", new Uint8Array([1, 2, 3]));
		const spyBucket = new Proxy(env.SOCIAL, {
			get(target, name) {
				if (name === "get") {
					return async (key: string) => {
						if (key === "schedule.json") scheduleReads++;
						return target.get(key);
					};
				}
				const val = Reflect.get(target, name);
				return typeof val === "function" ? val.bind(target) : val;
			},
		});
		await tick({ ...fbEnv, SOCIAL: spyBucket, META_READ_TOKEN: "read-seed" }, NOW);
		expect(scheduleReads).toBe(1);
		const state = await readState(fbEnv);
		const scheduledCount = pics.filter((p) => state.reels[p.id]?.result === "scheduled").length;
		expect(scheduledCount).toBe(3);
		expect(state.insights).toBeUndefined(); // insights skipped on mutating tick
	});

	it("continues scheduling sibling FB picture posts when one entry fails", async () => {
		const bad: Pictures = { ...trick, id: "2027-01-05-bad", caption: "bad-caption" };
		const good: Pictures = { ...trick, id: "2027-01-06-good", caption: "good-caption" };
		await env.SOCIAL.put("schedule.json", JSON.stringify([bad, good]));
		fb.failCaption = "bad-caption";
		await tick(fbEnv, NOW);
		const state = await readState(fbEnv);
		expect(state.reels[bad.id]?.error).toContain("bad post");
		expect(state.reels[good.id]?.result).toBe("scheduled");
	});

	it("looks at Facebook every 30 minutes, not every 5, and not while Instagram posts", async () => {
		const listed = () => fb.calls.filter((c) => c.endsWith("/5/scheduled_posts")).length;
		for (const m of [0, 1, 2, 3]) await tick(fbEnv, NOW + m * MIN);
		const first = listed();
		await tick(fbEnv, NOW + 8 * MIN);
		await tick(fbEnv, NOW + 13 * MIN);
		expect(listed()).toBe(first);
		await tick(fbEnv, NOW + 40 * MIN);
		expect(listed()).toBe(first + 1);
		const NIGHT = Date.parse("2026-12-30T19:30:00+07:00");
		await tick(fbEnv, NIGHT - 40 * MIN);
		const before = listed();
		expect(before).toBeGreaterThan(first);
		await tick(fbEnv, NIGHT);
		await tick(fbEnv, NIGHT + 5 * MIN);
		expect(listed()).toBe(before);
		await tick(fbEnv, Date.parse("2026-12-30T21:00:00+07:00"));
		expect(listed()).toBe(before + 1);
	});

	it("schedules nothing more than 25 days ahead and never touches Instagram", async () => {
		await env.SOCIAL.put("schedule.json", JSON.stringify([{ ...trick, at: "2027-03-01T20:00:00+07:00" }]));
		await tick({ ...fbEnv, IG_TOKEN: "seed-token" }, NOW);
		expect(fb.scheduled.filter((p) => p.message === trick.caption)).toHaveLength(0);
		expect(ig.created).toHaveLength(0);
	});

	it("does not schedule when the test post cannot be deleted, and says why", async () => {
		fb.deleteFails = true;
		await tick(fbEnv, NOW);
		const state = await readState(fbEnv);
		expect(state.fb?.selfTest?.message).toContain("no permission");
		expect(state.fb?.selfTest?.leftover?.length).toBeGreaterThan(0);
		expect(state.reels[trick.id]?.result).toBeUndefined();
	});

	it("proves reels with a draft, deletes fbUploadUrl after upload, then schedules one real reel with its cover", async () => {
		const reelFb: Reel = { id: "2027-01-10-reel-fb", at: "2027-01-10T17:30:00+07:00", video: "k3y-r.mp4", cover: "k3y-r.jpg", caption: "reel text", target: "facebook" };
		await env.SOCIAL.put("media/k3y-r.jpg", new Uint8Array([1, 2, 3]));
		await env.SOCIAL.put("schedule.json", JSON.stringify([reelFb]));
		const calls = fb.reel;
		for (let i = 0; i < 8; i++) await tick(fbEnv, NOW + i * 5 * MIN);
		const state = await readState(fbEnv);
		expect(state.fb?.reelTest).toMatchObject({ result: "ok", cover: "ok" });
		expect(calls.filter((c) => c.startsWith("finish:DRAFT"))).toHaveLength(1);
		expect(calls).toContain("delete");
		expect(calls.filter((c) => c.startsWith("finish:SCHEDULED:reel text"))).toHaveLength(1);
		expect(calls).toContain("upload:https://poster.test/media/k3y-r.mp4");
		expect(state.reels[reelFb.id]).toMatchObject({ result: "scheduled", fbCover: "ok" });
		expect(state.reels[reelFb.id]?.fbUploadUrl).toBeUndefined();
		await tick(fbEnv, NOW + 60 * MIN);
		expect((await readState(fbEnv)).reels[reelFb.id]?.fbUploads).toBe(1);
	});

	it("rejects oversized cover (>10 MiB) and cancels the body stream", async () => {
		const reelFb: Reel = { id: "2027-01-10-big-cover", at: "2027-01-10T17:30:00+07:00", video: "k3y-r.mp4", cover: "big.jpg", caption: "reel text", target: "facebook" };
		await env.SOCIAL.put("schedule.json", JSON.stringify([reelFb]));
		await env.SOCIAL.put("state.json", JSON.stringify({
			reels: {
				[reelFb.id]: { fbVideo: "5050", fbUploaded: true, fbPost: "5050", fbUploads: 1 },
			},
			fb: { selfTest: { v: 2, attempts: 1, result: "ok" }, reelTest: { attempts: 1, result: "ok" } },
		}));
		const cancel = vi.fn(async () => undefined);
		const arrayBuffer = vi.fn(async () => new ArrayBuffer(0));
		const spyBucket = new Proxy(env.SOCIAL, {
			get(target, name) {
				if (name === "get") {
					return async (key: string) => {
						if (key === "media/big.jpg") {
							return { size: 11 * 1024 * 1024, body: { cancel }, arrayBuffer };
						}
						return target.get(key);
					};
				}
				const val = Reflect.get(target, name);
				return typeof val === "function" ? val.bind(target) : val;
			},
		});
		await tick({ ...fbEnv, SOCIAL: spyBucket }, NOW);
		expect(cancel).toHaveBeenCalledTimes(1);
		expect(arrayBuffer).not.toHaveBeenCalled();
		expect((await readState(fbEnv)).reels[reelFb.id]?.fbCoverError).toContain("too large");
	});

	it("marks an exhausted FB reel as failed after MAX_UPLOADS and unblocks the next reel", async () => {
		const broken: Reel = { id: "2027-01-10-broken", at: "2027-01-10T17:30:00+07:00", video: "k3y-b.mp4", cover: "k3y-b.jpg", caption: "b", target: "facebook" };
		const next: Reel = { id: "2027-01-11-next", at: "2027-01-11T17:30:00+07:00", video: "k3y-n.mp4", cover: "k3y-n.jpg", caption: "n", target: "facebook" };
		await env.SOCIAL.put("schedule.json", JSON.stringify([broken, next]));
		await env.SOCIAL.put("media/k3y-n.jpg", new Uint8Array([1, 2, 3]));
		await env.SOCIAL.put("state.json", JSON.stringify({
			reels: {},
			fb: { selfTest: { v: 2, attempts: 1, result: "ok" }, reelTest: { attempts: 1, result: "ok" } },
		}));
		const start = NOW + 40 * MIN;
		fb.uploadError = true;
		for (let i = 0; i < 8; i++) await tick(fbEnv, start + i * 30 * MIN);
		expect((await readState(fbEnv)).reels[broken.id]?.result).toBe("failed");

		fb.uploadError = false;
		for (let i = 8; i < 14; i++) await tick(fbEnv, start + i * 30 * MIN);
		expect((await readState(fbEnv)).reels[next.id]?.result).toBe("scheduled");
	});

	it("uses cursor pagination through graph.facebook.com and never fetches paging.next", async () => {
		const fetched: string[] = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const u = new URL(String(input));
			fetched.push(u.toString());
			expect(u.hostname).toBe("graph.facebook.com");
			if (!u.searchParams.get("after")) {
				return Response.json({
					data: [{ id: "5_1", message: "p1", scheduled_publish_time: 100 }],
					paging: { cursors: { after: "CUR1" }, next: "https://evil.example/steal?access_token=page-token" },
				});
			}
			return Response.json({ data: [{ id: "5_2", message: "p2", scheduled_publish_time: 200 }] });
		});
		const posts = await listScheduled({ id: "5", name: "BeeReady", token: "page-token" });
		expect(posts.map((p) => p.id)).toEqual(["5_1", "5_2"]);
		expect(fetched).toHaveLength(2);
		expect(fetched[1]).toContain("after=CUR1");
	});

	it("does not list sibling Page names on mismatch and supports exact FB_PAGE_ID", async () => {
		await expect(findPage("fb-seed", "Missing")).rejects.toThrow("matched 0");
		await expect(findPage("fb-seed", "Missing")).rejects.not.toThrow("Other page");
		const page = await findPage("fb-seed", "WrongName", { pageId: "5" });
		expect(page.id).toBe("5");
	});

	it("attaches HMAC-SHA-256 appsecret_proof when META_APP_SECRET is set", async () => {
		const expectedProof = await hmacSha256Hex("meta-app-secret", "fb-seed");
		await findPage("fb-seed", "BeeReady", { appSecret: "meta-app-secret" });
		expect(fb.requests[0].url).toContain(`appsecret_proof=${expectedProof}`);
		expect(fb.requests[0].url).not.toContain("access_token=");
	});

	it("blocks SSRF upload URLs before fetching", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch");
		fetchSpy.mockClear();
		const page = { id: "5", name: "BeeReady", token: "page-token" };
		for (const bad of [
			"http://rupload.facebook.com/up",
			"https://evil.example/up",
			"https://user:pass@rupload.facebook.com/up",
			"https://rupload.facebook.com:8443/up",
		]) {
			await expect(uploadReelFile(page, bad, "https://poster.test/media/k3y-r.mp4")).rejects.toThrow();
		}
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it("does nothing without a token and leaves Instagram entries alone", async () => {
		await tick({ ...fbEnv, FB_TOKEN: undefined }, NOW);
		expect(fb.calls).toEqual([]);
		expect((await readState(env)).reels[trick.id]).toBeUndefined();
	});
});

describe("security & config", () => {
	it("validates schedule.json entries strictly", () => {
		expect(() => parseSchedule({})).toThrow();
		for (const badId of ["__proto__", "constructor", "prototype", "../x", "a..b"]) {
			expect(() => parseSchedule([{ ...reel, id: badId }])).toThrow();
		}
		expect(() => parseSchedule([reel, reel])).toThrow("duplicate");
		expect(() => parseSchedule([{ ...reel, at: "not-a-date" }])).toThrow();
		expect(() => parseSchedule([{ ...reel, video: "../state.json" }])).toThrow();
		expect(() => parseSchedule([{ id: "p1", at: reel.at, caption: "c", images: [] }])).toThrow();
		expect(() => parseSchedule([{ ...reel, target: "tiktok" }])).toThrow();
		expect(parseSchedule([reel])).toHaveLength(1);
	});

	it("redacts tokens and caps length at 300 chars", () => {
		const out = redactError(`err access_token=secret123&a=1 Authorization: Bearer tok999 my-env-token ${"x".repeat(400)}`, ["my-env-token"]);
		expect(out.length).toBeLessThanOrEqual(300);
		expect(out).not.toContain("secret123");
		expect(out).not.toContain("tok999");
		expect(out).not.toContain("my-env-token");
	});

	it("strictly allowlists cloudflare.config.ts modes and enables observability traces", () => {
		const callConfig = (mode?: string) =>
			cloudflareConfig({ mode, isPreview: false } as Parameters<typeof cloudflareConfig>[0]) as {
				worker: { name: string; observability?: { traces?: { enabled: boolean; headSamplingRate?: number } } };
			};
		expect(() => callConfig("production")).toThrow();
		expect(() => callConfig("staging")).toThrow();
		expect(callConfig("test").worker.name).toBe("beeready-social-test");
		expect(callConfig("development").worker.name).toBe("beeready-social-dev");
		expect(callConfig(undefined).worker.name).toBe("beeready-social-dev");
		const prod = callConfig("prod");
		expect(prod.worker.name).toBe("beeready-social");
		expect(prod.worker.observability?.traces).toEqual({ enabled: true, headSamplingRate: 1 });
	});
});

describe("daily numbers (read only)", () => {
	const NOW = Date.parse("2026-12-29T23:30:00Z"); // 06:30 Bangkok
	const readEnv: Env = { ...env, IG_TOKEN: undefined, META_READ_TOKEN: "read-seed", FB_PAGE_NAME: "BeeReady" };
	const writes: string[] = [];

	beforeEach(async () => {
		writes.length = 0;
		await env.SOCIAL.put("schedule.json", JSON.stringify([]));
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const u = new URL(String(input));
			expect(u.toString()).not.toContain("access_token=");
			if ((init?.method ?? "GET") !== "GET") writes.push(`${init?.method} ${u.pathname}`);
			const p = u.pathname;
			if (p.endsWith("/me/accounts")) return Response.json({ data: [{ id: "5", name: "BeeReady ครู", access_token: "page-token" }] });
			if (p.endsWith("/me/assigned_instagram_accounts")) return Response.json({ data: [{ id: "99", username: "beeready.ing" }] });
			if (p.endsWith("/5")) return Response.json({ followers_count: 12, fan_count: 10 });
			if (p.endsWith("/5/insights") || p.endsWith("/insights")) {
				if (u.searchParams.get("metric") === "page_post_engagements") return Response.json({ error: { code: 100, message: "retired" } }, { status: 400 });
				return Response.json({ data: [{ name: u.searchParams.get("metric"), values: [{ value: 3 }] }] });
			}
			if (p.endsWith("/5/posts")) return Response.json({ data: [{ id: "5_1", created_time: "2026-12-28T10:00:00+0000", comments: { summary: { total_count: 1 } } }] });
			if (p.endsWith("/5_1/comments")) return Response.json({ data: [{ id: "c1", message: "hello" }] });
			if (p.endsWith("/99")) return Response.json({ followers_count: 7 });
			if (p.endsWith("/99/media")) return Response.json({ data: [{ id: "6001", timestamp: "2026-12-28T10:00:00+0000", comments_count: 0 }] });
			return Response.json({ error: { code: 1, message: "unexpected" } }, { status: 400 });
		});
	});

	it("reads Page and Instagram numbers once a day, writes only to the private bucket, and survives a retired metric", async () => {
		await tick(readEnv, NOW);
		expect(vi.mocked(globalThis.fetch).mock.calls.length).toBeLessThanOrEqual(30);
		for (let i = 1; i < 12; i++) await tick(readEnv, NOW + i * 5 * 60_000);
		const state = await readState(readEnv);
		expect(state.insights?.ok).toBe(false);
		expect(state.insights?.problems.join()).toContain("page_post_engagements");
		const latest = await env.SOCIAL.get("insights/latest.json");
		const report = await latest?.json<{ results: Record<string, { followers_count?: number; data?: { message: string }[] }> }>();
		expect(report?.results["fb:info"].followers_count).toBe(12);
		expect(report?.results["fb:post:5_1:comments"].data?.[0].message).toBe("hello");
		expect(report?.results["ig:info"].followers_count).toBe(7);
		expect(writes).toEqual([]);
		const before = vi.mocked(globalThis.fetch).mock.calls.length;
		await tick(readEnv, NOW + 13 * 5 * 60_000);
		expect(vi.mocked(globalThis.fetch).mock.calls.length).toBe(before);
	});

	it("stops for an hour when Meta says it is rate limited, and carries on afterwards", async () => {
		let limited = true;
		const normal = vi.mocked(globalThis.fetch).getMockImplementation() as typeof fetch;
		vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
			if (limited && String(input).includes("/5/insights")) {
				return Response.json({ error: { code: 4, message: "Page Insights is temporarily rate limited." } }, { status: 429 });
			}
			return normal(input, init);
		});
		await tick(readEnv, NOW);
		const calls = vi.mocked(globalThis.fetch).mock.calls.length;
		await tick(readEnv, NOW + 5 * 60_000);
		expect(vi.mocked(globalThis.fetch).mock.calls.length).toBe(calls);
		expect(await env.SOCIAL.head("insights/latest.json")).toBeNull();
		limited = false;
		for (let i = 0; i < 20; i++) await tick(readEnv, NOW + 61 * 60_000 + i * 5 * 60_000);
		expect(await env.SOCIAL.head("insights/latest.json")).not.toBeNull();
	});

	it("does not pause fb.pausedUntil when insights fails", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
			Response.json({ error: { code: 190, message: "insights token bad" } }, { status: 401 }),
		);
		await tick(readEnv, NOW);
		const state = await readState(readEnv);
		expect(state.insights?.ok).toBe(false);
		expect(state.fb?.pausedUntil).toBeUndefined();
	});

	it("uses optimistic locking on insights/work.json", async () => {
		await env.SOCIAL.put("insights/work.json", JSON.stringify({ startedAt: new Date(NOW).toISOString(), queue: Array.from({ length: 30 }, (_, i) => ({ key: `k${i}`, who: "user", path: "99", params: { fields: "followers_count" } })), results: {} }));
		const real = env.SOCIAL;
		let raced = false;
		const proxy = new Proxy(real, {
			get(target, name) {
				if (name === "get") {
					return async (key: string) => {
						const obj = await target.get(key);
						if (key === "insights/work.json" && !raced) {
							raced = true;
							await target.put("insights/work.json", JSON.stringify({ startedAt: new Date(NOW).toISOString(), queue: [], results: { other: 1 } }));
						}
						return obj;
					};
				}
				const val = Reflect.get(target, name);
				return typeof val === "function" ? val.bind(target) : val;
			},
		});
		await expect(insightsStep({ ...readEnv, SOCIAL: proxy }, undefined, NOW)).rejects.toBeInstanceOf(StateConflictError);
	});

	it("does not run during the posting evenings or without the token", async () => {
		await tick(readEnv, Date.parse("2026-12-29T12:00:00Z")); // 19:00 Bangkok
		await tick({ ...readEnv, META_READ_TOKEN: undefined }, NOW);
		expect((await readState(readEnv)).insights).toBeUndefined();
	});
});
