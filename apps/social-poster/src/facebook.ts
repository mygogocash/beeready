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

/** Reels: start a session, hand Meta the video's address, wait until it has it, then finish as a draft or a scheduled reel. */
export async function startReel(page: Page): Promise<{ id: string; uploadUrl: string }> {
	const r = await call<{ video_id: string; upload_url: string }>(
		`${page.id}/video_reels`,
		{ upload_phase: "start", access_token: page.token },
		"POST",
	);
	return { id: r.video_id, uploadUrl: r.upload_url };
}

/** Meta downloads the file from `fileUrl` itself; nothing is sent from here but the address. */
export async function uploadReelFile(page: Page, uploadUrl: string, fileUrl: string): Promise<void> {
	let response: Response;
	try {
		response = await fetch(uploadUrl, {
			method: "POST",
			headers: { Authorization: `OAuth ${page.token}`, file_url: fileUrl },
			signal: AbortSignal.timeout(25_000),
		});
	} catch (error) {
		throw new FacebookError(`no answer from Facebook upload (${error instanceof Error ? error.name : "error"})`);
	}
	const json = (await response.json().catch(() => null)) as { success?: boolean; debug_info?: { message?: string } } | null;
	if (!response.ok || !json?.success) {
		throw new FacebookError(`upload HTTP ${response.status}: ${json?.debug_info?.message ?? "not accepted"}`);
	}
}

export type ReelUpload = "complete" | "waiting" | "error";

export async function reelUpload(page: Page, videoId: string): Promise<ReelUpload> {
	const r = await call<{ status?: { video_status?: string; uploading_phase?: { status?: string } } }>(
		videoId,
		{ fields: "status", access_token: page.token },
		"GET",
	);
	if (r.status?.video_status === "error" || r.status?.uploading_phase?.status === "error") return "error";
	return r.status?.uploading_phase?.status === "complete" ? "complete" : "waiting";
}

/** `DRAFT` is never shown to anyone; `SCHEDULED` publishes at `at` (more than 10 minutes and at most 29 days ahead). */
export async function finishReel(page: Page, videoId: string, state: "DRAFT" | "SCHEDULED", caption: string, at: number): Promise<void> {
	await call<{ success: boolean }>(
		`${page.id}/video_reels`,
		{
			upload_phase: "finish",
			video_id: videoId,
			video_state: state,
			description: caption,
			// The voices are AI, so the reels carry the AI label here too, as on Instagram.
			is_ai_generated: "true",
			...(state === "SCHEDULED" ? { scheduled_publish_time: String(Math.floor(at / 1000)) } : {}),
			access_token: page.token,
		},
		"POST",
	);
}

/** Our own cover picture for a reel (JPEG, up to 10 MB). */
export async function setCover(page: Page, videoId: string, jpeg: ArrayBuffer): Promise<void> {
	const form = new FormData();
	form.set("source", new Blob([jpeg], { type: "image/jpeg" }), "cover.jpg");
	form.set("is_preferred", "true");
	form.set("access_token", page.token);
	let response: Response;
	try {
		response = await fetch(`${API}/${videoId}/thumbnails`, { method: "POST", body: form, signal: AbortSignal.timeout(25_000) });
	} catch (error) {
		throw new FacebookError(`no answer from Facebook (${error instanceof Error ? error.name : "error"})`);
	}
	const json = (await response.json().catch(() => null)) as { success?: boolean; error?: { code?: number; message?: string } } | null;
	if (!response.ok || json?.error || !json?.success) {
		throw new FacebookError(`cover HTTP ${response.status}, code ${json?.error?.code ?? "none"}: ${json?.error?.message ?? "not accepted"}`);
	}
}

/** A plain read of any Graph API address. Only used by the numbers job, which never writes. */
export function graphGet<T>(path: string, params: Record<string, string>): Promise<T> {
	return call<T>(path, params, "GET");
}
