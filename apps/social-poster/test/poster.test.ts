import { env as testEnv } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Env } from "../src/env";
import worker from "../src/index";
import { type Reel, readState, tick } from "../src/poster";

const env: Env = { ...(testEnv as unknown as Env), IG_TOKEN: "seed-token" };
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
	created: [] as Record<string, string>[],
	published: [] as string[],
	refreshed: [] as string[],
};

beforeEach(async () => {
	Object.assign(ig, { username: "beeready.ing", status: "FINISHED", publishFails: false, created: [], published: [], refreshed: [] });
	for (const o of (await env.SOCIAL.list()).objects) await env.SOCIAL.delete(o.key);
	await env.SOCIAL.put("schedule.json", JSON.stringify([reel]));
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const url = new URL(String(input));
		const body = new URLSearchParams(String(init?.body ?? ""));
		const path = url.pathname;
		if (path === "/refresh_access_token") {
			ig.refreshed.push(url.searchParams.get("access_token")!);
			return Response.json({ access_token: `fresh-${ig.refreshed.length}`, expires_in: 5_184_000 });
		}
		if (path.endsWith("/me")) return Response.json({ data: [{ user_id: "99", username: ig.username }] });
		if (path.endsWith("/99/media")) {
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
		expect((await readState(env)).lastError?.message).toContain("another Instagram account");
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
					if (key === "token.json" && !opened) {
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

describe("token", () => {
	it("refreshes weekly, stores it encrypted, and starts over with a new secret", async () => {
		await tick(env, AT - 20 * DAY);
		await tick(env, AT - 19 * DAY);
		expect(ig.refreshed).toEqual([]);
		await tick(env, AT - 12 * DAY);
		await tick(env, AT - 4 * DAY);
		expect(ig.refreshed).toEqual(["seed-token", "fresh-1"]);
		expect(await (await env.SOCIAL.get("token.json"))!.text()).not.toMatch(/seed-token|fresh-/);
		await tick({ ...env, IG_TOKEN: "second-seed" }, AT - 3 * DAY);
		await tick({ ...env, IG_TOKEN: "second-seed" }, AT + 5 * DAY);
		expect(ig.refreshed[2]).toBe("second-seed");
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
		for (const path of ["/schedule.json", "/media/schedule.json", "/media/../token.json", "/media/none.mp4", "/"]) {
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
