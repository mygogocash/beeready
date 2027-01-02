import { appSecretProof, assertGraphPath, assertMetaId, redactError } from "./security";

/** The few calls of Meta's "Instagram API with Unified Login" that publishing a reel or a set of pictures needs. */
const API = "https://graph.facebook.com/v27.0";

export type ContainerStatus = "IN_PROGRESS" | "FINISHED" | "PUBLISHED" | "ERROR" | "EXPIRED";

/** Carries Meta's error code and message only, never the request or token. */
export class InstagramError extends Error {}

function wrapId(id: unknown, label: string): string {
	try {
		return assertMetaId(id, label);
	} catch (error) {
		throw new InstagramError(error instanceof Error ? error.message : `invalid ${label}`);
	}
}

async function call<T>(
	path: string,
	params: Record<string, string>,
	method: "GET" | "POST",
	token: string,
	appSecret?: string,
): Promise<T> {
	let safePath: string;
	try {
		safePath = assertGraphPath(path);
	} catch (error) {
		throw new InstagramError(error instanceof Error ? error.message : "invalid Graph API path");
	}
	const body = new URLSearchParams();
	for (const [k, v] of Object.entries(params)) {
		if (k.toLowerCase() === "access_token") continue;
		body.set(k, v);
	}
	const proof = await appSecretProof(token, appSecret);
	if (proof) body.set("appsecret_proof", proof);
	const query = body.toString();
	const url = method === "GET" ? `${API}/${safePath}${query ? `?${query}` : ""}` : `${API}/${safePath}`;
	let response: Response;
	try {
		response = await fetch(url, {
			method,
			headers: { Authorization: `Bearer ${token}` },
			...(method === "POST" ? { body } : {}),
			redirect: "manual",
			signal: AbortSignal.timeout(25_000),
		});
	} catch (error) {
		throw new InstagramError(
			redactError(`no answer from Instagram (${error instanceof Error ? error.name : "error"})`, [token, appSecret]),
		);
	}
	const json = (await response.json().catch(() => null)) as (T & { error?: { code?: number; message?: string } }) | null;
	if (!response.ok || !json || json.error) {
		throw new InstagramError(
			redactError(`HTTP ${response.status}, code ${json?.error?.code ?? "none"}: ${json?.error?.message ?? "no message"}`, [
				token,
				appSecret,
			]),
		);
	}
	return json;
}

/** The id of the Instagram account with this name, if the token's system user is assigned to it. */
export async function accountId(token: string, username: string, appSecret?: string): Promise<string> {
	const r = await call<{ data?: { id: string; username: string }[] }>(
		"me/assigned_instagram_accounts",
		{ fields: "id,username", limit: "100" },
		"GET",
		token,
		appSecret,
	);
	const found = r.data?.find((a) => a.username === username);
	if (!found) throw new InstagramError(`the token has no access to the Instagram account ${username}`);
	return wrapId(found.id, "Instagram account ID");
}

export async function createReel(
	token: string,
	accountId: string,
	reel: { videoUrl: string; coverUrl: string; caption: string },
	appSecret?: string,
): Promise<string> {
	const id = wrapId(accountId, "Instagram account ID");
	const r = await call<{ id: string }>(
		`${id}/media`,
		{
			media_type: "REELS",
			video_url: reel.videoUrl,
			cover_url: reel.coverUrl,
			caption: reel.caption,
			share_to_feed: "true",
			// The voices are AI, so the reels carry Instagram's AI label, as they do on Facebook.
			is_ai_generated: "true",
		},
		"POST",
		token,
		appSecret,
	);
	return wrapId(r.id, "Instagram container ID");
}

/** One picture of a set. It gets its caption and becomes visible only through createCarousel. */
export async function createPicture(token: string, accountId: string, imageUrl: string, appSecret?: string): Promise<string> {
	const id = wrapId(accountId, "Instagram account ID");
	const r = await call<{ id: string }>(
		`${id}/media`,
		{ image_url: imageUrl, is_carousel_item: "true" },
		"POST",
		token,
		appSecret,
	);
	return wrapId(r.id, "Instagram container ID");
}

/** One post out of several finished pictures, in this order. */
export async function createCarousel(
	token: string,
	accountId: string,
	pictures: string[],
	caption: string,
	appSecret?: string,
): Promise<string> {
	const id = wrapId(accountId, "Instagram account ID");
	const safePictures = pictures.map((pic) => wrapId(pic, "Instagram picture container ID"));
	const r = await call<{ id: string }>(
		`${id}/media`,
		{ media_type: "CAROUSEL", children: safePictures.join(","), caption },
		"POST",
		token,
		appSecret,
	);
	return wrapId(r.id, "Instagram container ID");
}

export async function containerStatus(token: string, containerId: string, appSecret?: string): Promise<ContainerStatus> {
	const id = wrapId(containerId, "Instagram container ID");
	const r = await call<{ status_code: ContainerStatus }>(id, { fields: "status_code" }, "GET", token, appSecret);
	return r.status_code;
}

/** Meta's own words for why a container is in ERROR. Only the text, never the request or token. */
export async function containerReason(token: string, containerId: string, appSecret?: string): Promise<string> {
	try {
		const id = wrapId(containerId, "Instagram container ID");
		const r = await call<{ status?: string }>(id, { fields: "status" }, "GET", token, appSecret);
		return redactError(r.status ?? "no reason given", [token, appSecret]);
	} catch (error) {
		return redactError(`reason not readable (${error instanceof Error ? error.message : "error"})`, [token, appSecret]);
	}
}

export async function publish(token: string, accountId: string, containerId: string, appSecret?: string): Promise<string> {
	const id = wrapId(accountId, "Instagram account ID");
	const creationId = wrapId(containerId, "Instagram container ID");
	const r = await call<{ id: string }>(`${id}/media_publish`, { creation_id: creationId }, "POST", token, appSecret);
	return wrapId(r.id, "Instagram media ID");
}

export function readBack(
	token: string,
	mediaId: string,
	appSecret?: string,
): Promise<{ permalink: string; caption?: string }> {
	const id = wrapId(mediaId, "Instagram media ID");
	return call(id, { fields: "permalink,caption" }, "GET", token, appSecret);
}

/** Read only: the newest posts of the account, so a retry can see whether the post is already live (posted by hand or by an earlier try). */
export async function newestMedia(
	token: string,
	accountId: string,
	appSecret?: string,
): Promise<{ permalink: string; timestamp: string; caption?: string; media_product_type?: string; media_type?: string }[]> {
	const id = wrapId(accountId, "Instagram account ID");
	const r = await call<{
		data?: { permalink: string; timestamp: string; caption?: string; media_product_type?: string; media_type?: string }[];
	}>(`${id}/media`, { fields: "permalink,timestamp,caption,media_product_type,media_type", limit: "5" }, "GET", token, appSecret);
	return r.data ?? [];
}
