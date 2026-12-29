import type { Env } from "./env";
import { readState, tick } from "./poster";

/** Videos and covers for Instagram's downloader. The keys are random, and nothing lists them. */
async function media(request: Request, env: Env, key: string): Promise<Response> {
	const head = request.method === "HEAD";
	const object = head
		? await env.SOCIAL.head(`media/${key}`)
		: await env.SOCIAL.get(`media/${key}`, { range: request.headers });
	if (!object) return new Response("Not found", { status: 404 });
	const headers = new Headers({
		"accept-ranges": "bytes",
		"content-type": key.endsWith(".mp4") ? "video/mp4" : "image/jpeg",
		etag: object.httpEtag,
		"x-content-type-options": "nosniff",
		"x-robots-tag": "noindex",
	});
	const range = object.range as { offset?: number; length?: number } | undefined;
	const offset = range?.offset ?? 0;
	const length = range?.length ?? object.size - offset;
	const partial = !head && request.headers.has("range") && length < object.size;
	headers.set("content-length", String(length));
	if (partial) headers.set("content-range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
	return new Response("body" in object ? (object as R2ObjectBody).body : null, { status: partial ? 206 : 200, headers });
}

/** What happened to each reel, for the daily check. No token, caption or media key in it. */
async function status(env: Env): Promise<Response> {
	const state = await readState(env);
	return Response.json({
		connected: Boolean(env.IG_TOKEN),
		numbers: { connected: Boolean(env.META_READ_TOKEN), ...(state.insights ? { at: state.insights.at, ok: state.insights.ok, problems: state.insights.problems } : {}) },
		instagramCheck: state.igHealth ?? null,
		facebook: { connected: Boolean(env.FB_TOKEN), ...(state.fb ?? {}) },
		// Look here right after each posting time: anything that is not published, scheduled or still waiting.
		attention: Object.entries(state.reels)
			.filter(([, s]) => s.result === "failed" || s.result === "missed" || (s.error && !s.result))
			.map(([id, s]) => ({ id, result: s.result ?? "trying", reason: s.error ?? null })),
		lastRun: state.lastRun ?? null,
		lastError: state.lastError ?? null,
		reels: Object.fromEntries(
			Object.entries(state.reels).map(([id, s]) => [
				id,
				{ result: s.result ?? null, test: s.test?.result ?? null, permalink: s.permalink ?? null, captionOk: s.captionOk ?? null, ...(s.error ? { reason: s.error } : {}) },
			]),
		),
	}, { headers: { "cache-control": "no-store" } });
}

export default {
	async fetch(request, env) {
		if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
		const { pathname } = new URL(request.url);
		if (pathname === "/status") return status(env);
		const key = /^\/media\/([\w-]+\.(?:mp4|jpg))$/.exec(pathname)?.[1];
		return key ? media(request, env, key) : new Response("Not found", { status: 404 });
	},
	async scheduled(controller, env) {
		await tick(env, controller.scheduledTime);
	},
} satisfies ExportedHandler<Env>;
