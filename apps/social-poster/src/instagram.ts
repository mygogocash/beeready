/** The few calls of Meta's "Instagram API with Unified Login" that publishing a reel or a set of pictures needs. */
const API = "https://graph.facebook.com/v27.0";

export type ContainerStatus = "IN_PROGRESS" | "FINISHED" | "PUBLISHED" | "ERROR" | "EXPIRED";

/** Carries Meta's error code and message only, never the request (its URL holds the token). */
export class InstagramError extends Error {}

async function call<T>(url: string, params: Record<string, string>, method: "GET" | "POST"): Promise<T> {
	const body = new URLSearchParams(params);
	let response: Response;
	try {
		response = await fetch(method === "GET" ? `${url}?${body}` : url, {
			method,
			...(method === "POST" ? { body } : {}),
			signal: AbortSignal.timeout(25_000),
		});
	} catch (error) {
		throw new InstagramError(`no answer from Instagram (${error instanceof Error ? error.name : "error"})`);
	}
	const json = (await response.json().catch(() => null)) as (T & { error?: { code?: number; message?: string } }) | null;
	if (!response.ok || !json || json.error) {
		throw new InstagramError(`HTTP ${response.status}, code ${json?.error?.code ?? "none"}: ${json?.error?.message ?? "no message"}`);
	}
	return json;
}

/** The id of the Instagram account with this name, if the token's system user is assigned to it. */
export async function accountId(token: string, username: string): Promise<string> {
	const r = await call<{ data?: { id: string; username: string }[] }>(
		`${API}/me/assigned_instagram_accounts`,
		{ fields: "id,username", limit: "100", access_token: token },
		"GET",
	);
	const found = r.data?.find((a) => a.username === username);
	if (!found) throw new InstagramError(`the token has no access to the Instagram account ${username}`);
	return found.id;
}

export async function createReel(
	token: string,
	accountId: string,
	reel: { videoUrl: string; coverUrl: string; caption: string },
): Promise<string> {
	const r = await call<{ id: string }>(
		`${API}/${accountId}/media`,
		{
			media_type: "REELS",
			video_url: reel.videoUrl,
			cover_url: reel.coverUrl,
			caption: reel.caption,
			share_to_feed: "true",
			// The voices are AI, so the reels carry Instagram's AI label, as they do on Facebook.
			is_ai_generated: "true",
			access_token: token,
		},
		"POST",
	);
	return r.id;
}

/** One picture of a set. It gets its caption and becomes visible only through createCarousel. */
export async function createPicture(token: string, accountId: string, imageUrl: string): Promise<string> {
	const r = await call<{ id: string }>(
		`${API}/${accountId}/media`,
		{ image_url: imageUrl, is_carousel_item: "true", access_token: token },
		"POST",
	);
	return r.id;
}

/** One post out of several finished pictures, in this order. */
export async function createCarousel(token: string, accountId: string, pictures: string[], caption: string): Promise<string> {
	const r = await call<{ id: string }>(
		`${API}/${accountId}/media`,
		{ media_type: "CAROUSEL", children: pictures.join(","), caption, access_token: token },
		"POST",
	);
	return r.id;
}

export async function containerStatus(token: string, containerId: string): Promise<ContainerStatus> {
	const r = await call<{ status_code: ContainerStatus }>(
		`${API}/${containerId}`,
		{ fields: "status_code", access_token: token },
		"GET",
	);
	return r.status_code;
}

/** Meta's own words for why a container is in ERROR. Only the text, never the request. */
export async function containerReason(token: string, containerId: string): Promise<string> {
	try {
		const r = await call<{ status?: string }>(`${API}/${containerId}`, { fields: "status", access_token: token }, "GET");
		return (r.status ?? "no reason given").slice(0, 300);
	} catch (error) {
		return `reason not readable (${error instanceof Error ? error.message : "error"})`.slice(0, 300);
	}
}

export async function publish(token: string, accountId: string, containerId: string): Promise<string> {
	const r = await call<{ id: string }>(
		`${API}/${accountId}/media_publish`,
		{ creation_id: containerId, access_token: token },
		"POST",
	);
	return r.id;
}

export function readBack(token: string, mediaId: string): Promise<{ permalink: string; caption?: string }> {
	return call(`${API}/${mediaId}`, { fields: "permalink,caption", access_token: token }, "GET");
}

/** Read only: the newest posts of the account, so a retry can see whether the post is already live (posted by hand or by an earlier try). */
export async function newestMedia(token: string, accountId: string): Promise<{ permalink: string; timestamp: string; caption?: string; media_product_type?: string; media_type?: string }[]> {
	const r = await call<{ data?: { permalink: string; timestamp: string; caption?: string; media_product_type?: string; media_type?: string }[] }>(
		`${API}/${accountId}/media`,
		{ fields: "permalink,timestamp,caption,media_product_type,media_type", limit: "5", access_token: token },
		"GET",
	);
	return r.data ?? [];
}
