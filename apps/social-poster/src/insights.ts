import type { Env } from "./env";
import { FacebookError, findPage, graphGet } from "./facebook";
import { accountId } from "./instagram";

/** Daily numbers for the Facebook Page and Instagram, read only. Written to the private bucket, never shown in /status. */
export interface InsightsState {
	at: string;
	ok: boolean;
	/** What could not be read, by name, with Meta's reason. A metric Meta no longer offers must not stop the rest. */
	problems: string[];
}

const KEY = "insights/latest.json";
const HOUR = 3_600_000;
const POSTS = 20;

/** Page-level and post-level metrics are tried one by one, because Meta renames and retires them. */
const PAGE_METRICS = ["page_media_view", "page_total_media_view_unique", "page_post_engagements", "page_follows", "page_daily_follows_unique", "page_daily_unfollows_unique"];
const POST_METRICS = ["post_media_view", "post_total_media_view_unique", "post_reactions_by_type_total", "post_clicks"];
const IG_ACCOUNT_METRICS = ["views", "reach", "profile_views", "accounts_engaged", "total_interactions"];
const IG_MEDIA_METRICS = ["views", "reach", "likes", "comments", "shares", "saved", "total_interactions"];

/** Runs once a day outside the posting evenings (Bangkok 18:00 to 21:59), at most 22 hours after the last run. */
export function insightsDue(env: Env, last: InsightsState | undefined, now: number): boolean {
	if (!env.META_READ_TOKEN?.trim()) return false;
	const bangkokHour = new Date(now + 7 * HOUR).getUTCHours();
	if (bangkokHour >= 18 && bangkokHour <= 21) return false;
	return !last || now - Date.parse(last.at) >= 22 * HOUR;
}

async function metric(path: string, name: string, extra: Record<string, string>, token: string, problems: string[]): Promise<unknown> {
	try {
		const r = await graphGet<{ data?: unknown[] }>(path, { metric: name, ...extra, access_token: token });
		return r.data ?? [];
	} catch (e) {
		problems.push(`${path.split("/").pop()} ${name}: ${e instanceof Error ? e.message : String(e)}`);
		return null;
	}
}

export async function readInsights(env: Env, now: number): Promise<{ state: InsightsState; report: unknown }> {
	const token = env.META_READ_TOKEN?.trim() as string;
	const problems: string[] = [];
	const guard = async <T>(what: string, run: () => Promise<T>): Promise<T | null> => {
		try {
			return await run();
		} catch (e) {
			problems.push(`${what}: ${e instanceof Error ? e.message : String(e)}`);
			return null;
		}
	};

	const page = await findPage(token, env.FB_PAGE_NAME);
	const pageInfo = await guard("page", () =>
		graphGet<{ followers_count?: number; fan_count?: number }>(page.id, { fields: "followers_count,fan_count", access_token: page.token }),
	);
	const pageInsights: Record<string, unknown> = {};
	for (const m of PAGE_METRICS) pageInsights[m] = await metric(`${page.id}/insights`, m, { period: "day" }, page.token, problems);

	const posts = await guard("posts", () =>
		graphGet<{ data?: { id: string; created_time: string; message?: string; permalink_url?: string; comments?: { summary?: { total_count?: number } }; shares?: { count?: number } }[] }>(
			`${page.id}/posts`,
			{ fields: "id,created_time,message,permalink_url,comments.summary(true).limit(0),shares", limit: String(POSTS), access_token: page.token },
		),
	);
	const facebook = [];
	for (const p of posts?.data ?? []) {
		const insights: Record<string, unknown> = {};
		for (const m of POST_METRICS) insights[m] = await metric(`${p.id}/insights`, m, {}, page.token, problems);
		const comments =
			(p.comments?.summary?.total_count ?? 0) > 0
				? await guard(`fb comments ${p.id}`, () =>
						graphGet<{ data?: unknown[] }>(`${p.id}/comments`, { fields: "id,message,created_time,like_count", limit: "50", access_token: page.token }),
					)
				: null;
		facebook.push({ id: p.id, created: p.created_time, permalink: p.permalink_url, shares: p.shares?.count ?? 0, insights, comments: comments?.data ?? [] });
	}

	const ig = await guard("instagram account", () => accountId(token, env.IG_USERNAME));
	let instagram: unknown = null;
	if (ig) {
		const info = await guard("ig info", () => graphGet<unknown>(ig, { fields: "followers_count,follows_count,media_count", access_token: token }));
		const account: Record<string, unknown> = {};
		for (const m of IG_ACCOUNT_METRICS) account[m] = await metric(`${ig}/insights`, m, { period: "day", metric_type: "total_value" }, token, problems);
		const media = await guard("ig media", () =>
			graphGet<{ data?: { id: string; timestamp: string; media_product_type?: string; permalink?: string; like_count?: number; comments_count?: number }[] }>(
				`${ig}/media`,
				{ fields: "id,timestamp,media_product_type,permalink,like_count,comments_count", limit: String(POSTS), access_token: token },
			),
		);
		const items = [];
		for (const m of media?.data ?? []) {
			const insights: Record<string, unknown> = {};
			for (const name of IG_MEDIA_METRICS) insights[name] = await metric(`${m.id}/insights`, name, {}, token, problems);
			const comments =
				(m.comments_count ?? 0) > 0
					? await guard(`ig comments ${m.id}`, () =>
							graphGet<{ data?: unknown[] }>(`${m.id}/comments`, { fields: "id,text,timestamp,username,like_count", limit: "50", access_token: token }),
						)
					: null;
			items.push({ ...m, insights, comments: comments?.data ?? [] });
		}
		instagram = { info, account, media: items };
	}

	const at = new Date(now).toISOString();
	return {
		state: { at, ok: problems.length === 0, problems: problems.slice(0, 20) },
		report: { at, facebook: { page: page.name, info: pageInfo, insights: pageInsights, posts: facebook }, instagram },
	};
}

export async function saveInsights(env: Env, report: unknown, now: number): Promise<void> {
	const body = JSON.stringify(report);
	const day = new Date(now + 7 * HOUR).toISOString().slice(0, 10);
	await env.SOCIAL.put(`insights/${day}.json`, body);
	await env.SOCIAL.put(KEY, body);
}

export { FacebookError };
