/** The few Graph API calls that scheduling picture posts on BeeReady's own Facebook Page needs. */
const API = "https://graph.facebook.com/v27.0";

/** Carries Meta's error code and message only, never the request (its URL can hold a token). */
export class FacebookError extends Error {}

async function call<T>(path: string, params: Record<string, string>, method: "GET" | "POST" | "DELETE"): Promise<T> {
	const body = new URLSearchParams(params);
	let response: Response;
	try {
		response = await fetch(method === "POST" ? `${API}/${path}` : `${API}/${path}?${body}`, {
			method,
			...(method === "POST" ? { body } : {}),
			signal: AbortSignal.timeout(25_000),
		});
	} catch (error) {
		throw new FacebookError(`no answer from Facebook (${error instanceof Error ? error.name : "error"})`);
	}
	const json = (await response.json().catch(() => null)) as (T & { error?: { code?: number; message?: string } }) | null;
	if (!response.ok || !json || json.error) {
		throw new FacebookError(`HTTP ${response.status}, code ${json?.error?.code ?? "none"}: ${json?.error?.message ?? "no message"}`);
	}
	return json;
}

export interface Page {
	id: string;
	name: string;
	/** The Page's own token, made from the system user token. Kept in memory only. */
	token: string;
}

/** The one Page the system user can manage whose name contains `nameHint`. */
export async function findPage(userToken: string, nameHint: string): Promise<Page> {
	const r = await call<{ data?: { id: string; name: string; access_token: string }[] }>(
		"me/accounts",
		{ fields: "id,name,access_token", limit: "100", access_token: userToken },
		"GET",
	);
	const hits = (r.data ?? []).filter((p) => p.name.includes(nameHint));
	if (hits.length !== 1) {
		const names = (r.data ?? []).map((p) => p.name).join(" | ");
		throw new FacebookError(`expected one Page named like "${nameHint}", the token sees: ${names || "none"}`);
	}
	return { id: hits[0].id, name: hits[0].name, token: hits[0].access_token };
}

/** One picture, uploaded but not shown anywhere until a post attaches it. */
export async function uploadPhoto(page: Page, imageUrl: string): Promise<string> {
	const r = await call<{ id: string }>(`${page.id}/photos`, { url: imageUrl, published: "false", access_token: page.token }, "POST");
	return r.id;
}

/** A post with these pictures, in this order, that Facebook publishes by itself at `at` (10 minutes to 30 days ahead). */
export async function schedulePost(page: Page, photoIds: string[], message: string, at: number): Promise<string> {
	const attached = Object.fromEntries(photoIds.map((id, i) => [`attached_media[${i}]`, JSON.stringify({ media_fbid: id })]));
	const r = await call<{ id: string }>(
		`${page.id}/feed`,
		{
			message,
			published: "false",
			scheduled_publish_time: String(Math.floor(at / 1000)),
			...attached,
			access_token: page.token,
		},
		"POST",
	);
	return r.id;
}

export interface ScheduledPost {
	id: string;
	/** Unix seconds. */
	at: number;
	pictures: number;
	/** What the first attachment is, e.g. "album" or "photo", to tell a pair from a single picture. */
	kind: string;
	message: string;
}

/** Every post waiting for its time, as shown in Meta's Scheduled list. */
export async function listScheduled(page: Page): Promise<ScheduledPost[]> {
	const out: ScheduledPost[] = [];
	let url: string | undefined;
	for (let i = 0; i < 5; i++) {
		const r: {
			data?: { id: string; message?: string; scheduled_publish_time?: number | string; attachments?: { data?: { media_type?: string; subattachments?: { data?: unknown[] } }[] } }[];
			paging?: { next?: string };
		} = url
			? await fetch(url, { signal: AbortSignal.timeout(25_000) }).then((x) => x.json())
			: await call(
					`${page.id}/scheduled_posts`,
					{
						fields: "id,message,scheduled_publish_time,attachments{media_type,subattachments.limit(10){media_type}}",
						limit: "50",
						access_token: page.token,
					},
					"GET",
				);
		for (const p of r.data ?? []) {
			const first = p.attachments?.data?.[0];
			out.push({
				id: p.id,
				at: Number(p.scheduled_publish_time ?? 0),
				pictures: first?.subattachments?.data?.length ?? (first ? 1 : 0),
				kind: first?.media_type ?? "none",
				message: p.message ?? "",
			});
		}
		url = r.paging?.next;
		if (!url) break;
	}
	return out;
}

/** Deletes a post or a picture of this Page. */
export async function remove(page: Page, id: string): Promise<void> {
	await call<{ success: boolean }>(id, { access_token: page.token }, "DELETE");
}
