import { env as testEnv } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Env } from "../src/env";
import worker from "../src/index";
import { type Pictures, type Reel, readState, tick } from "../src/poster";

const env: Env = { ...(testEnv as unknown as Env), IG_TOKEN: "seed-token", FB_PAGE_NAME: "BeeReady" };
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
	created: [] as Record<string, string>[],
	published: [] as string[],
	/** What the account's newest-posts list answers. */
	newest: [] as Record<string, string>[],
};

beforeEach(async () => {
	Object.assign(ig, { username: "beeready.ing", status: "FINISHED", publishFails: false, refuse: "", created: [], published: [], newest: [] });
	for (const o of (await env.SOCIAL.list()).objects) await env.SOCIAL.delete(o.key);
	await env.SOCIAL.put("schedule.json", JSON.stringify([reel]));
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const url = new URL(String(input));
		const body = new URLSearchParams(String(init?.body ?? ""));
		const path = url.pathname;
		if (path.endsWith("/me/assigned_instagram_accounts")) {
			return Response.json({ data: [{ id: "11", username: "other" }, { id: "99", username: ig.username }] });
		}
		if (path.endsWith("/99/media") && init?.method !== "POST") return Response.json({ data: ig.newest });
		if (path.endsWith("/99/media")) {
			if (ig.refuse && body.get("video_url")?.endsWith(ig.refuse)) {
				return Response.json({ error: { code: 9004, message: "refused" } }, { status: 400 });
			}
			ig.created.push(Object.fromEntries(body));
			return Response.json({ id: `c${ig.created.length}` });
		}
		if (path.endsWith("/99/media_publish")) {
			ig.published.push(body.get("creation_id")!);
			if (ig.publishFails) return Response.json({ error: { code: 2, message: "try later" } }, { status: 500 });
			return Response.json({ id: "m1" });
		}
		if (path.endsWith("/m1")) return Response.json({ permalink: "https://www.instagram.com/reel/x/", caption: reel.caption });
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
		expect(ig.published).toEqual(["c1"]);
		expect(await stateOf()).toMatchObject({ result: "published", captionOk: true, permalink: "https://www.instagram.com/reel/x/" });
	});

	it("does nothing without a token, and marks a reel missed after two hours", async () => {
		await tick({ ...env, IG_TOKEN: undefined }, AT);
		expect(ig.created).toHaveLength(0);
		await tick(env, AT + 121 * MIN);
		expect(ig.created).toHaveLength(0);
		expect((await stateOf())?.result).toBe("missed");
	});

	it("never posts to another account", async () => {
		ig.username = "gogocash";
		await tick(env, AT - 15 * MIN);
		await tick(env, AT);
		expect(ig.created).toHaveLength(0);
		expect((await readState(env)).lastError?.message).toContain("no access to the Instagram account beeready.ing");
	});

	it("retries a failed publish with the same upload only", async () => {
		await tick(env, AT - 15 * MIN);
		ig.publishFails = true;
		await tick(env, AT);
		expect((await stateOf())?.result).toBeUndefined();
		ig.publishFails = false;
		await tick(env, AT + 5 * MIN);
		expect(ig.published).toEqual(["c1", "c1"]);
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
		const shown = (await (await worker.fetch(new Request("https://poster.test/status") as never, env)).json()) as { attention: { id: string; result: string }[] };
		expect(shown.attention).toEqual([expect.objectContaining({ id: reel.id, result: "failed" })]);
	});

	it("stops when another run changed the state meanwhile", async () => {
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
						await target.put("state.json", JSON.stringify(await readState(env)));
						await target.put("state.json", JSON.stringify({ ...(await readState(env)), lastRun: "other" }));
					}
					return object;
				};
			},
		});
		await expect(tick({ ...env, SOCIAL: raced }, AT)).rejects.toThrow("another run");
		expect(ig.published).toEqual([]);
	});

	it("tests a future file without publishing it", async () => {
		await tick(env, AT - 2 * DAY);
		await tick(env, AT - 2 * DAY + 5 * MIN);
		await tick(env, AT - 2 * DAY + 10 * MIN);
		expect(ig.created).toHaveLength(1);
		expect(ig.published).toEqual([]);
		expect((await stateOf())?.test?.result).toBe("ok");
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
		expect(ig.created[2]).toMatchObject({ media_type: "CAROUSEL", children: "c1,c2", caption: trick.caption });
		await tick(env, TRICK_AT - 10 * MIN);
		expect(ig.published).toEqual([]);
		await tick(env, TRICK_AT);
		await tick(env, TRICK_AT + 5 * MIN);
		expect(ig.created).toHaveLength(3);
		expect(ig.published).toEqual(["c3"]);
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
		expect(ig.created[4]).toMatchObject({ children: "c3,c4" });
		await tick(env, TRICK_AT + 5 * MIN);
		expect(ig.published).toEqual(["c5"]);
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
	const get = (path: string, init?: RequestInit) =>
		worker.fetch(new Request(`https://poster.test${path}`, init) as never, env);

	it("serves media, whole and in parts, and nothing else from the bucket", async () => {
		await env.SOCIAL.put("media/k3y-a.mp4", "0123456789");
		expect(await (await get("/media/k3y-a.mp4")).text()).toBe("0123456789");
		const part = await get("/media/k3y-a.mp4", { headers: { range: "bytes=2-4" } });
		expect([part.status, part.headers.get("content-range"), await part.text()]).toEqual([206, "bytes 2-4/10", "234"]);
		const head = await get("/media/k3y-a.mp4", { method: "HEAD" });
		expect([head.status, head.headers.get("content-length")]).toEqual([200, "10"]);
		for (const path of ["/schedule.json", "/media/schedule.json", "/media/../state.json", "/media/none.mp4", "/"]) {
			expect((await get(path)).status).toBe(404);
		}
	});

	it("shows the status without captions or media keys", async () => {
		await tick(env, AT - 15 * MIN);
		await tick(env, AT);
		const text = await (await get("/status")).text();
		expect(JSON.parse(text)).toMatchObject({ connected: true, reels: { [reel.id]: { result: "published" } } });
		expect(text).not.toMatch(/k3y|seed-token|คำถาม/);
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
	const fb = { calls: [] as string[], scheduled: [] as { id: string; message?: string; scheduled_publish_time: number }[], deleted: [] as string[], deleteFails: false, reel: [] as string[] };

	beforeEach(async () => {
		Object.assign(fb, { calls: [], scheduled: [], deleted: [], deleteFails: false, reel: [] });
		await env.SOCIAL.put("schedule.json", JSON.stringify([trick]));
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = new URL(String(input));
			const body = new URLSearchParams(String(init?.body ?? ""));
			const method = init?.method ?? "GET";
			fb.calls.push(`${method} ${url.pathname}`);
			if (url.pathname.endsWith("/me/accounts")) {
				return Response.json({ data: [{ id: "7", name: "Other page", access_token: "x" }, { id: "5", name: "BeeReady ครู", access_token: "page-token" }] });
			}
			if (url.pathname.endsWith("/5/scheduled_posts")) return Response.json({ data: fb.scheduled });
			if (url.pathname.endsWith("/5/photos")) return Response.json({ id: `ph${fb.calls.length}` });
			if (url.pathname.endsWith("/5/feed")) {
				const id = `5_post${fb.calls.length}`;
				fb.scheduled.push({ id, message: body.get("message") ?? "", scheduled_publish_time: Number(body.get("scheduled_publish_time")) });
				return Response.json({ id });
			}
			if (url.pathname.endsWith("/5/video_reels")) {
				fb.reel.push(`${body.get("upload_phase")}:${body.get("video_state") ?? ""}:${body.get("description") ?? ""}`);
				return Response.json(body.get("upload_phase") === "start" ? { video_id: `v${fb.reel.length}`, upload_url: "https://rupload.test/up" } : { success: true });
			}
			if (url.hostname === "rupload.test") {
				fb.reel.push(`upload:${new Headers(init?.headers).get("file_url")}`);
				return Response.json({ success: true });
			}
			if (url.pathname.endsWith("/thumbnails")) {
				fb.reel.push("cover");
				return Response.json({ success: true });
			}
			if (method === "GET" && /\/v\d+$/.test(url.pathname)) return Response.json({ status: { uploading_phase: { status: "complete" } } });
			if (method === "DELETE") {
				if (method === "DELETE") fb.reel.push("delete");
				if (fb.deleteFails) return Response.json({ error: { code: 200, message: "no permission" } }, { status: 403 });
				fb.deleted.push(url.pathname.slice(1).replace(/^v27\.0\//, ""));
				return Response.json({ success: true });
			}
			return Response.json({ error: { code: 1, message: "unexpected" } }, { status: 400 });
		});
	});

	it("proves the key once with a far-off test post it deletes, then schedules the pair", async () => {
		await tick(fbEnv, NOW);
		const state = await readState(fbEnv);
		expect(state.fb?.selfTest).toMatchObject({ result: "ok" });
		expect(fb.deleted).toHaveLength(2);
		expect(state.reels[trick.id]).toMatchObject({ result: "scheduled" });
		expect(fb.scheduled.filter((p) => p.message === trick.caption)).toHaveLength(1);
		await tick(fbEnv, NOW + 5 * MIN);
		expect(fb.scheduled.filter((p) => p.message === trick.caption)).toHaveLength(1);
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

	it("proves reels with a draft, then schedules one real reel with its cover, one at a time", async () => {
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
		await tick(fbEnv, NOW + 60 * MIN);
		expect((await readState(fbEnv)).reels[reelFb.id]?.fbUploads).toBe(1);
	});

	it("does nothing without a token and leaves Instagram entries alone", async () => {
		await tick({ ...fbEnv, FB_TOKEN: undefined }, NOW);
		expect(fb.calls).toEqual([]);
		expect((await readState(env)).reels[trick.id]).toBeUndefined();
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
			if (p.endsWith("/99/media")) return Response.json({ data: [{ id: "m1", timestamp: "2026-12-28T10:00:00+0000", comments_count: 0 }] });
			return Response.json({ error: { code: 1, message: "unexpected" } }, { status: 400 });
		});
	});

	it("reads Page and Instagram numbers once a day, writes only to the private bucket, and survives a retired metric", async () => {
		// A run is done in small steps of a few reads per 5 minutes.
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
		expect(vi.mocked(globalThis.fetch).mock.calls.length).toBe(calls); // nothing at all is asked
		expect(await env.SOCIAL.head("insights/latest.json")).toBeNull();
		limited = false;
		for (let i = 0; i < 20; i++) await tick(readEnv, NOW + 61 * 60_000 + i * 5 * 60_000);
		expect(await env.SOCIAL.head("insights/latest.json")).not.toBeNull();
	});

	it("does not run during the posting evenings or without the token", async () => {
		await tick(readEnv, Date.parse("2026-12-29T12:00:00Z")); // 19:00 Bangkok
		await tick({ ...readEnv, META_READ_TOKEN: undefined }, NOW);
		expect((await readState(readEnv)).insights).toBeUndefined();
	});
});
