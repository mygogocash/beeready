import {
	appSecretProof,
	assertGraphPath,
	assertMetaId,
	redactError,
	validateUploadUrl,
} from "./security";

/** The few Graph API calls that scheduling picture posts on BeeReady's own Facebook Page needs. */
const API = "https://graph.facebook.com/v27.0";

/** Carries Meta's error code and message only, never the request or token. */
export class FacebookError extends Error {}

function wrapId(id: unknown, label: string): string {
	try {
		return assertMetaId(id, label);
	} catch (error) {
		throw new FacebookError(error instanceof Error ? error.message : `invalid ${label}`);
	}
}

async function call<T>(
	path: string,
	params: Record<string, string>,
	method: "GET" | "POST" | "DELETE",
	token: string,
	appSecret?: string,
): Promise<T> {
	let safePath: string;
	try {
		safePath = assertGraphPath(path);
	} catch (error) {
		throw new FacebookError(error instanceof Error ? error.message : "invalid Graph API path");
	}
	const body = new URLSearchParams();
	for (const [k, v] of Object.entries(params)) {
		if (k.toLowerCase() === "access_token") continue;
		body.set(k, v);
	}
	const proof = await appSecretProof(token, appSecret);
	if (proof) body.set("appsecret_proof", proof);
	const query = body.toString();
	const url = method === "POST" ? `${API}/${safePath}` : `${API}/${safePath}${query ? `?${query}` : ""}`;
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
		throw new FacebookError(
			redactError(`no answer from Facebook (${error instanceof Error ? error.name : "error"})`, [token, appSecret]),
		);
	}
	const json = (await response.json().catch(() => null)) as (T & { error?: { code?: number; message?: string } }) | null;
	if (!response.ok || !json || json.error) {
		throw new FacebookError(
			redactError(`HTTP ${response.status}, code ${json?.error?.code ?? "none"}: ${json?.error?.message ?? "no message"}`, [
				token,
				appSecret,
			]),
		);
	}
	return json;
}

export interface Page {
	id: string;
	name: string;
	/** The Page's own token, made from the system user token. Kept in memory only. */
	token: string;
	/** Optional Meta App Secret for appsecret_proof. Kept in memory only. */
	appSecret?: string;
}

/** The one Page the system user can manage matching `opts.pageId` (if set) or containing `nameHint`. */
export async function findPage(
	userToken: string,
	nameHint: string,
	opts?: { pageId?: string; appSecret?: string },
): Promise<Page> {
	const targetId = opts?.pageId?.trim() ? wrapId(opts.pageId.trim(), "Facebook Page ID") : undefined;
	const r = await call<{ data?: { id: string; name: string; access_token: string }[] }>(
		"me/accounts",
		{ fields: "id,name,access_token", limit: "100" },
		"GET",
		userToken,
		opts?.appSecret,
	);
	const hits = (r.data ?? []).filter((p) => (targetId ? p.id === targetId : p.name.includes(nameHint)));
	if (hits.length !== 1) {
		throw new FacebookError(
			targetId
				? `expected Page ID "${targetId}" to be accessible (matched ${hits.length})`
				: `expected one Page matching "${nameHint}" (matched ${hits.length})`,
		);
	}
	const pageId = wrapId(hits[0].id, "Facebook Page ID");
	if (!hits[0].access_token) throw new FacebookError("matched Facebook Page did not include a token");
	return { id: pageId, name: hits[0].name, token: hits[0].access_token, appSecret: opts?.appSecret };
}

/** One picture, uploaded but not shown anywhere until a post attaches it. */
export async function uploadPhoto(page: Page, imageUrl: string): Promise<string> {
	const pageId = wrapId(page.id, "Facebook Page ID");
	const r = await call<{ id: string }>(`${pageId}/photos`, { url: imageUrl, published: "false" }, "POST", page.token, page.appSecret);
	return wrapId(r.id, "Facebook photo ID");
}

/** A post with these pictures, in this order, that Facebook publishes by itself at `at` (10 minutes to 30 days ahead). */
export async function schedulePost(page: Page, photoIds: string[], message: string, at: number): Promise<string> {
	const pageId = wrapId(page.id, "Facebook Page ID");
	const attached = Object.fromEntries(
		photoIds.map((id, i) => [`attached_media[${i}]`, JSON.stringify({ media_fbid: wrapId(id, "Facebook photo ID") })]),
	);
	const r = await call<{ id: string }>(
		`${pageId}/feed`,
		{
			message,
			published: "false",
			scheduled_publish_time: String(Math.floor(at / 1000)),
			...attached,
		},
		"POST",
		page.token,
		page.appSecret,
	);
	return wrapId(r.id, "Facebook post ID");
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

/** Every post waiting for its time, as shown in Meta's Scheduled list. Uses cursor pagination through call(). */
export async function listScheduled(page: Page): Promise<ScheduledPost[]> {
	const pageId = wrapId(page.id, "Facebook Page ID");
	const out: ScheduledPost[] = [];
	let after: string | undefined;
	for (let i = 0; i < 5; i++) {
		const r = await call<{
			data?: {
				id: string;
				message?: string;
				scheduled_publish_time?: number | string;
				attachments?: { data?: { media_type?: string; subattachments?: { data?: unknown[] } }[] };
			}[];
			paging?: { cursors?: { after?: string }; next?: string };
		}>(
			`${pageId}/scheduled_posts`,
			{
				fields: "id,message,scheduled_publish_time,attachments{media_type,subattachments.limit(10){media_type}}",
				limit: "50",
				...(after ? { after } : {}),
			},
			"GET",
			page.token,
			page.appSecret,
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
		const nextCursor = r.paging?.cursors?.after;
		if (!nextCursor || nextCursor === after || !r.paging?.next) break;
		after = nextCursor;
	}
	return out;
}

/** Deletes a post or a picture of this Page. */
export async function remove(page: Page, id: string): Promise<void> {
	const targetId = wrapId(id, "Facebook object ID");
	await call<{ success: boolean }>(targetId, {}, "DELETE", page.token, page.appSecret);
}

/** Reels: start a session, hand Meta the video's address, wait until it has it, then finish as a draft or a scheduled reel. */
export async function startReel(page: Page): Promise<{ id: string; uploadUrl: string }> {
	const pageId = wrapId(page.id, "Facebook Page ID");
	const r = await call<{ video_id: string; upload_url: string }>(
		`${pageId}/video_reels`,
		{ upload_phase: "start" },
		"POST",
		page.token,
		page.appSecret,
	);
	const videoId = wrapId(r.video_id, "Facebook video ID");
	let safeUploadUrl: string;
	try {
		safeUploadUrl = validateUploadUrl(r.upload_url).toString();
	} catch (error) {
		throw new FacebookError(error instanceof Error ? error.message : "invalid Facebook upload URL");
	}
	return { id: videoId, uploadUrl: safeUploadUrl };
}

/** Meta downloads the file from `fileUrl` itself; nothing is sent from here but the address. */
export async function uploadReelFile(page: Page, uploadUrl: string, fileUrl: string): Promise<void> {
	let target: URL;
	try {
		target = validateUploadUrl(uploadUrl);
	} catch (error) {
		throw new FacebookError(error instanceof Error ? error.message : "invalid Facebook upload URL");
	}
	let response: Response;
	try {
		response = await fetch(target.toString(), {
			method: "POST",
			headers: { Authorization: `OAuth ${page.token}`, file_url: fileUrl },
			redirect: "manual",
			signal: AbortSignal.timeout(25_000),
		});
	} catch (error) {
		throw new FacebookError(
			redactError(`no answer from Facebook upload (${error instanceof Error ? error.name : "error"})`, [page.token, page.appSecret]),
		);
	}
	const json = (await response.json().catch(() => null)) as { success?: boolean; debug_info?: { message?: string } } | null;
	if (!response.ok || !json?.success) {
		throw new FacebookError(
			redactError(`upload HTTP ${response.status}: ${json?.debug_info?.message ?? "not accepted"}`, [page.token, page.appSecret]),
		);
	}
}

export type ReelUpload = "complete" | "waiting" | "error";

export async function reelUpload(page: Page, videoId: string): Promise<ReelUpload> {
	const id = wrapId(videoId, "Facebook video ID");
	const r = await call<{ status?: { video_status?: string; uploading_phase?: { status?: string } } }>(
		id,
		{ fields: "status" },
		"GET",
		page.token,
		page.appSecret,
	);
	if (r.status?.video_status === "error" || r.status?.uploading_phase?.status === "error") return "error";
	return r.status?.uploading_phase?.status === "complete" ? "complete" : "waiting";
}

/** `DRAFT` is never shown to anyone; `SCHEDULED` publishes at `at` (more than 10 minutes and at most 29 days ahead). */
export async function finishReel(page: Page, videoId: string, state: "DRAFT" | "SCHEDULED", caption: string, at: number): Promise<void> {
	const pageId = wrapId(page.id, "Facebook Page ID");
	const id = wrapId(videoId, "Facebook video ID");
	await call<{ success: boolean }>(
		`${pageId}/video_reels`,
		{
			upload_phase: "finish",
			video_id: id,
			video_state: state,
			description: caption,
			// The voices are AI, so the reels carry the AI label here too, as on Instagram.
			is_ai_generated: "true",
			...(state === "SCHEDULED" ? { scheduled_publish_time: String(Math.floor(at / 1000)) } : {}),
		},
		"POST",
		page.token,
		page.appSecret,
	);
}

/** Our own cover picture for a reel (JPEG, up to 10 MB). */
export async function setCover(page: Page, videoId: string, jpeg: ArrayBuffer): Promise<void> {
	const id = wrapId(videoId, "Facebook video ID");
	const form = new FormData();
	form.set("source", new Blob([jpeg], { type: "image/jpeg" }), "cover.jpg");
	form.set("is_preferred", "true");
	const proof = await appSecretProof(page.token, page.appSecret);
	if (proof) form.set("appsecret_proof", proof);
	let response: Response;
	try {
		response = await fetch(`${API}/${id}/thumbnails`, {
			method: "POST",
			headers: { Authorization: `Bearer ${page.token}` },
			body: form,
			redirect: "manual",
			signal: AbortSignal.timeout(25_000),
		});
	} catch (error) {
		throw new FacebookError(
			redactError(`no answer from Facebook (${error instanceof Error ? error.name : "error"})`, [page.token, page.appSecret]),
		);
	}
	const json = (await response.json().catch(() => null)) as { success?: boolean; error?: { code?: number; message?: string } } | null;
	if (!response.ok || json?.error || !json?.success) {
		throw new FacebookError(
			redactError(`cover HTTP ${response.status}, code ${json?.error?.code ?? "none"}: ${json?.error?.message ?? "not accepted"}`, [
				page.token,
				page.appSecret,
			]),
		);
	}
}

/** A plain read of any Graph API address. Only used by the numbers job, which never writes. */
export function graphGet<T>(path: string, params: Record<string, string>, token: string, appSecret?: string): Promise<T> {
	return call<T>(path, params, "GET", token, appSecret);
}
