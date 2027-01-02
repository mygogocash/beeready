import type { Env } from "./env";
import { findPage, graphGet, type Page } from "./facebook";
import { accountId } from "./instagram";
import { assertMetaId, redactError, StateConflictError } from "./security";

/** Daily numbers for the Facebook Page and Instagram, read only. The report goes to the private bucket, never into /status. */
export interface InsightsState {
	at: string;
	ok: boolean;
	/** What could not be read, by name, with Meta's reason. A metric Meta no longer offers must not stop the rest. */
	problems: string[];
}

const LATEST = "insights/latest.json";
const WORK = "insights/work.json";
const HOUR = 3_600_000;
const POSTS = 20;
/** A Worker run may make only so many outside calls, and Meta should be asked gently: a few calls per 5 minutes. */
const CALLS_PER_RUN = 25;

const PAGE_METRICS = ["page_media_view", "page_total_media_view_unique", "page_post_engagements", "page_follows", "page_daily_follows_unique", "page_daily_unfollows_unique"];
const IG_ACCOUNT_METRICS = ["views", "reach", "profile_views", "accounts_engaged", "total_interactions"];
const POST_METRICS = "post_media_view,post_total_media_view_unique,post_reactions_by_type_total,post_clicks";
const IG_MEDIA_METRICS = "views,reach,likes,comments,shares,saved,total_interactions";

/** One read. `who` says which token: the Page's own or the system user's. */
interface Task {
	key: string;
	who: "page" | "user";
	path: string;
	params: Record<string, string>;
}

interface Work {
	startedAt: string;
	queue: Task[];
	/** Set when Meta says "slow down": nothing is read before this time. */
	retryAt?: string;
	/** key -> data, or {error} */
	results: Record<string, unknown>;
}

function insightsDue(env: Env, last: InsightsState | undefined, now: number): boolean {
	if (!env.META_READ_TOKEN?.trim()) return false;
	if (!last) return true;
	// a report held up by a rate limit is tried again after an hour, a clean one after 22 hours
	const wait = last.problems.some((p) => /rate limit|HTTP 429|running/i.test(p)) ? HOUR : 22 * HOUR;
	return now - Date.parse(last.at) >= wait;
}

/** Meta's paging links carry the access key in the address, so they never go into the report. */
function withoutPaging(v: unknown): unknown {
	if (Array.isArray(v)) return v.map(withoutPaging);
	if (v && typeof v === "object") {
		return Object.fromEntries(
			Object.entries(v as Record<string, unknown>)
				.filter(([k]) => k !== "paging")
				.map(([k, x]) => [k, withoutPaging(x)]),
		);
	}
	return v;
}

const first = (n: number) => String(n);

/** Plans the reads of one run. Lists come first; the per-post reads are added once the lists are known. */
function plan(page: Page, ig: string | null): Task[] {
	const t: Task[] = [
		{ key: "fb:info", who: "page", path: page.id, params: { fields: "followers_count,fan_count" } },
		...PAGE_METRICS.map((m): Task => ({ key: `fb:page:${m}`, who: "page", path: `${page.id}/insights`, params: { metric: m, period: "day" } })),
		{
			key: "fb:posts",
			who: "page",
			path: `${page.id}/posts`,
			params: { fields: "id,created_time,permalink_url,shares,comments.summary(true).limit(0)", limit: first(POSTS) },
		},
	];
	if (ig) {
		t.push(
			{ key: "ig:info", who: "user", path: ig, params: { fields: "followers_count,follows_count,media_count" } },
			...IG_ACCOUNT_METRICS.map((m): Task => ({ key: `ig:account:${m}`, who: "user", path: `${ig}/insights`, params: { metric: m, period: "day", metric_type: "total_value" } })),
			{
				key: "ig:media",
				who: "user",
				path: `${ig}/media`,
				params: { fields: "id,timestamp,media_product_type,permalink,like_count,comments_count", limit: first(POSTS) },
			},
		);
	}
	return t;
}

/** When a list has been read, the reads for each of its items are queued. */
function followUp(task: Task, data: unknown): Task[] {
	const rows = (data as { data?: { id: string; comments?: { summary?: { total_count?: number } }; comments_count?: number }[] } | null)?.data ?? [];
	if (task.key === "fb:posts") {
		return rows.flatMap((p): Task[] => {
			let id: string;
			try {
				id = assertMetaId(p.id, "Facebook post ID");
			} catch {
				return [];
			}
			return [
				{ key: `fb:post:${id}:insights`, who: "page", path: `${id}/insights`, params: { metric: POST_METRICS } },
				...((p.comments?.summary?.total_count ?? 0) > 0
					? [{ key: `fb:post:${id}:comments`, who: "page", path: `${id}/comments`, params: { fields: "id,message,created_time,like_count", limit: "50" } } as Task]
					: []),
			];
		});
	}
	if (task.key === "ig:media") {
		return rows.flatMap((m): Task[] => {
			let id: string;
			try {
				id = assertMetaId(m.id, "Instagram media ID");
			} catch {
				return [];
			}
			return [
				{ key: `ig:media:${id}:insights`, who: "user", path: `${id}/insights`, params: { metric: IG_MEDIA_METRICS } },
				...((m.comments_count ?? 0) > 0
					? [{ key: `ig:media:${id}:comments`, who: "user", path: `${id}/comments`, params: { fields: "id,text,timestamp,username,like_count", limit: "50" } } as Task]
					: []),
			];
		});
	}
	return [];
}

/** One step of the daily read: starts a run, or does the next few reads of the run in progress. Only GET calls are made. */
export async function insightsStep(env: Env, previous: InsightsState | undefined, now: number): Promise<InsightsState | undefined> {
	const token = env.META_READ_TOKEN?.trim();
	if (!token) return undefined;
	const appSecret = env.META_APP_SECRET?.trim() || undefined;
	const bangkokHour = new Date(now + 7 * HOUR).getUTCHours();
	if (bangkokHour >= 18 && bangkokHour <= 21) return undefined;
	const stored = await env.SOCIAL.get(WORK);
	if (!stored && !insightsDue(env, previous, now)) return undefined;
	const workEtag = stored?.etag ?? null;
	const kept = stored ? await stored.json<Work>() : null;
	if (kept?.retryAt && now < Date.parse(kept.retryAt)) return { at: kept.startedAt, ok: false, problems: ["running"] };
	const page = await findPage(token, env.FB_PAGE_NAME, { pageId: env.FB_PAGE_ID, appSecret });
	const secrets = [token, page.token, appSecret];
	let work: Work;
	if (kept) work = kept;
	else {
		const ig = await accountId(token, env.IG_USERNAME, appSecret).catch(() => null);
		work = { startedAt: new Date(now).toISOString(), queue: plan(page, ig), results: {} };
	}
	delete work.retryAt;
	for (let i = 0; i < CALLS_PER_RUN && work.queue.length > 0; i++) {
		const task = work.queue.shift() as Task;
		try {
			const data = await graphGet<unknown>(task.path, task.params, task.who === "page" ? page.token : token, appSecret);
			work.results[task.key] = withoutPaging(data);
			work.queue.push(...followUp(task, data));
		} catch (e) {
			const message = redactError(e, secrets);
			if (/rate limit|code (4|17|32|613):|HTTP 429/i.test(message)) {
				// Meta asked us to slow down: keep the read for later and leave it alone for an hour.
				work.queue.unshift(task);
				work.retryAt = new Date(now + HOUR).toISOString();
				break;
			}
			work.results[task.key] = { error: message };
		}
	}
	if (work.queue.length > 0) {
		const saved = await env.SOCIAL.put(
			WORK,
			JSON.stringify(work),
			workEtag ? { onlyIf: { etagMatches: workEtag } } : { onlyIf: { etagDoesNotMatch: "*" } },
		);
		if (!saved) throw new StateConflictError("another run changed insights work");
		return { at: work.startedAt, ok: false, problems: ["running"] };
	}
	const current = await env.SOCIAL.head(WORK);
	if ((current?.etag ?? null) !== workEtag) {
		throw new StateConflictError("another run changed insights work");
	}
	const problems = Object.entries(work.results).flatMap(([k, v]) => (v && typeof v === "object" && "error" in v ? [`${k}: ${redactError((v as { error: unknown }).error, secrets)}`] : []));
	const body = JSON.stringify({ at: work.startedAt, page: page.name, results: work.results });
	await env.SOCIAL.put(`insights/${new Date(Date.parse(work.startedAt) + 7 * HOUR).toISOString().slice(0, 10)}.json`, body);
	await env.SOCIAL.put(LATEST, body);
	await env.SOCIAL.delete(WORK);
	return { at: work.startedAt, ok: problems.length === 0, problems: problems.slice(0, 20) };
}
