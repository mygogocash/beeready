/** The few calls of Meta's "Instagram API with Instagram Login" that publishing a reel needs. */
const HOST = "https://graph.instagram.com";
const API = `${HOST}/v27.0`;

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

export async function refreshToken(token: string): Promise<{ token: string; expiresInSeconds: number }> {
	const r = await call<{ access_token: string; expires_in: number }>(
		`${HOST}/refresh_access_token`,
		{ grant_type: "ig_refresh_token", access_token: token },
		"GET",
	);
	return { token: r.access_token, expiresInSeconds: r.expires_in };
}

export async function account(token: string): Promise<{ id: string; username: string }> {
	type Me = { user_id: string; username: string };
	const r = await call<Partial<Me> & { data?: Me[] }>(`${API}/me`, { fields: "user_id,username", access_token: token }, "GET");
	const me = r.data?.[0] ?? r;
	if (!me.user_id || !me.username) throw new InstagramError("the account answer has no id or name");
	return { id: String(me.user_id), username: me.username };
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

export async function containerStatus(token: string, containerId: string): Promise<ContainerStatus> {
	const r = await call<{ status_code: ContainerStatus }>(
		`${API}/${containerId}`,
		{ fields: "status_code", access_token: token },
		"GET",
	);
	return r.status_code;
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
