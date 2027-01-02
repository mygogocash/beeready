import type { Env } from "./env";
import {
	finishReel,
	findPage,
	listScheduled,
	type Page,
	reelUpload,
	remove,
	schedulePost,
	setCover,
	startReel,
	uploadPhoto,
	uploadReelFile,
} from "./facebook";
import { type InsightsState, insightsStep } from "./insights";
import {
	accountId,
	containerReason,
	containerStatus,
	createCarousel,
	createPicture,
	createReel,
	newestMedia,
	publish,
	readBack,
} from "./instagram";
import {
	envSecrets,
	FORBIDDEN_IDS,
	isRateLimitOrAuthError,
	logEvent,
	MEDIA_KEY_RE,
	redactError,
	SAFE_ID_RE,
	signMediaUrl,
	StateConflictError,
} from "./security";

export { StateConflictError } from "./security";

interface Planned {
	/** Unique and never reused, e.g. "2026-12-29" for that day's reel, "2026-12-29-trick" for its pictures. */
	id: string;
	/** Posting time with its offset, e.g. "2026-12-29T19:00:00+07:00". */
	at: string;
	caption: string;
}

/** Media are keys under media/ in the bucket; each starts with a random part, so nobody can guess it. */
export interface Reel extends Planned {
	/** "facebook" = a reel scheduled on the Facebook Page by Meta itself; absent = Instagram. */
	target?: "facebook";
	video: string;
	cover: string;
}

/** Several pictures in one post: JPEG, all the same shape, in the order people swipe them. */
export interface Pictures extends Planned {
	images: string[];
	/** "facebook" = scheduled on the Facebook Page (Meta publishes it by itself); absent = Instagram. */
	target?: "facebook";
}

/** One entry of schedule.json, written when a batch is uploaded (README.md). */
export type Entry = Reel | Pictures;

/** What Instagram holds of an entry, not visible to anyone until it is published. */
interface Upload {
	/** The pictures of a set, uploaded one step before the post that joins them. */
	pictures?: string[];
	container?: string;
}

interface EntryState extends Upload {
	uploads?: number;
	/** Set just before the publish call: from here on, no second upload is ever made. */
	publishStartedAt?: string;
	result?: "published" | "missed" | "failed" | "scheduled";
	/** Set by hand before a retry: look at the account's newest posts first and do not upload if this one is already live. */
	recheck?: boolean;
	/** Why it went wrong, in Meta's words (no key, no caption). Shown in /status. */
	error?: string;
	/** Facebook only: set just before the schedule call, so a retry looks for the post before making another. */
	fbStartedAt?: string;
	/** Facebook only: the scheduled post, which Meta publishes at the time. */
	fbPost?: string;
	/** Facebook reels only: Meta's video id and upload address, how often an upload was started, and the cover result. */
	fbVideo?: string;
	fbUploadUrl?: string;
	fbUploaded?: boolean;
	fbUploads?: number;
	fbCover?: "ok" | "failed";
	fbCoverTries?: number;
	fbCoverError?: string;
	mediaId?: string;
	permalink?: string;
	/** Whether the live caption equals the planned one. */
	captionOk?: boolean;
	/** The early test upload that proves Instagram accepts the file. It is never published. */
	test?: Upload & { result?: "ok" | "failed" };
}

export interface State {
	/** Every entry by id, pictures too; the name is from when there were only reels. */
	reels: Record<string, EntryState>;
	lastRun?: string;
	lastError?: { at: string; message: string };
	/** After an Instagram 429/401/rate-limit error, skip Instagram API calls until this timestamp. */
	igPausedUntil?: string;
	/** What the Facebook side found: Page name, its scheduled posts, and the one-time check. */
	fb?: FbState;
	/** Read-only Instagram check every 30 minutes, so a blocked key shows up in /status before a post is due. */
	insights?: InsightsState;
	igHealth?: { at: string; ok: boolean; message?: string };
}

export interface FbState {
	page?: string;
	/** When Facebook was last looked at; see facebookDue. */
	checkedAt?: string;
	scheduled?: { at: string; pictures: number; kind: string; mine: boolean; pairLine: boolean }[];
	/** After a Facebook error the Worker leaves Facebook alone until then, so a block is not hit every 5 minutes. */
	pausedUntil?: string;
	/** One-time proof for reels: a draft reel with our cover is made and deleted. Nothing is shown to anyone. */
	reelTest?: { attempts: number; step?: ReelStep; result?: "ok" | "failed"; cover?: "ok" | "failed"; message?: string; leftover?: string };
	selfTest?: { v?: number; attempts: number; result?: "ok" | "failed"; message?: string; leftover?: string[] };
	lastError?: { at: string; message: string };
}

const STATE_KEY = "state.json";
const MINUTE = 60_000;
/** Instagram needs a minute or so to process a video; upload this long before the posting time. */
const UPLOAD_LEAD = 20 * MINUTE;
/** After this, an entry is marked missed rather than posted at an odd hour. */
const LATE_LIMIT = 120 * MINUTE;
const MAX_UPLOADS = 4;
const MAX_FB_PICTURES_PER_RUN = 3;
const MAX_COVER_BYTES = 10 * 1024 * 1024;
const SELF_TEST_VERSION = 2;

interface TickContext {
	mutated: boolean;
	secrets: readonly (string | undefined)[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Strictly validates schedule.json entries before any state mutation or outbound Meta call. */
export function parseSchedule(raw: unknown): Entry[] {
	if (!Array.isArray(raw)) throw new Error("schedule.json must be an array");
	const seen = new Set<string>();
	const entries: Entry[] = [];
	for (let i = 0; i < raw.length; i++) {
		const item = raw[i];
		if (!isPlainObject(item)) throw new Error(`schedule[${i}] must be an object`);
		const id = item.id;
		if (typeof id !== "string" || !SAFE_ID_RE.test(id) || FORBIDDEN_IDS.has(id) || id.includes("..")) {
			throw new Error(`schedule[${i}] has invalid id`);
		}
		if (seen.has(id)) throw new Error(`schedule[${i}] has duplicate id "${id}"`);
		seen.add(id);

		const at = item.at;
		if (typeof at !== "string" || !Number.isFinite(Date.parse(at))) {
			throw new Error(`schedule[${i}] (${id}) has invalid timestamp`);
		}
		const caption = item.caption;
		if (typeof caption !== "string") {
			throw new Error(`schedule[${i}] (${id}) must have a string caption`);
		}
		const target = item.target;
		if (target !== undefined && target !== "facebook") {
			throw new Error(`schedule[${i}] (${id}) has invalid target`);
		}

		const hasVideo = Object.hasOwn(item, "video");
		const hasImages = Object.hasOwn(item, "images");
		if (hasVideo === hasImages) {
			throw new Error(`schedule[${i}] (${id}) must specify either video+cover or images`);
		}
		if (hasVideo) {
			const video = item.video;
			const cover = item.cover;
			if (typeof video !== "string" || !MEDIA_KEY_RE.test(video)) {
				throw new Error(`schedule[${i}] (${id}) has invalid video key`);
			}
			if (typeof cover !== "string" || !MEDIA_KEY_RE.test(cover)) {
				throw new Error(`schedule[${i}] (${id}) has invalid cover key`);
			}
			entries.push({ id, at, caption, ...(target ? { target } : {}), video, cover });
		} else {
			const images = item.images;
			if (!Array.isArray(images) || images.length === 0 || !images.every((k): k is string => typeof k === "string" && MEDIA_KEY_RE.test(k))) {
				throw new Error(`schedule[${i}] (${id}) must have a non-empty images array of valid media keys`);
			}
			entries.push({ id, at, caption, ...(target ? { target } : {}), images: [...images] });
		}
	}
	return entries;
}

class Store {
	private constructor(
		private readonly bucket: R2Bucket,
		readonly state: State,
		private etag: string | null,
		private lastSaved: string,
	) {}

	static async open(bucket: R2Bucket): Promise<Store> {
		const object = await bucket.get(STATE_KEY);
		const state = object ? await object.json<State>() : { reels: {} };
		if (!state.reels || typeof state.reels !== "object") state.reels = {};
		return new Store(bucket, state, object?.etag ?? null, JSON.stringify(state));
	}

	/** Saves only if no other run changed the state since it was read; otherwise throws StateConflictError. */
	async save(): Promise<void> {
		const serialized = JSON.stringify(this.state);
		const saved = await this.bucket.put(
			STATE_KEY,
			serialized,
			this.etag ? { onlyIf: { etagMatches: this.etag } } : { onlyIf: { etagDoesNotMatch: "*" } },
		);
		if (!saved) throw new StateConflictError("another run changed the state");
		this.etag = saved.etag;
		this.lastSaved = serialized;
	}

	/** Writes state.json only when serialized state differs from the last loaded or saved snapshot. */
	async saveIfDirty(): Promise<boolean> {
		const serialized = JSON.stringify(this.state);
		if (serialized === this.lastSaved) return false;
		await this.save();
		return true;
	}
}

export async function readState(env: Env): Promise<State> {
	return (await Store.open(env.SOCIAL)).state;
}

/** One cron run: moves the due entries one step forward, or tests one future file when none is due. */
export async function tick(env: Env, now: number): Promise<void> {
	const secrets = envSecrets(env);
	const scheduleObj = await env.SOCIAL.get("schedule.json");
	if (!scheduleObj) return;
	let everything: Entry[];
	try {
		everything = parseSchedule(await scheduleObj.json<unknown>());
	} catch (e) {
		const message = redactError(e, secrets);
		logEvent("error", "schedule_invalid", { error: message });
		throw new Error(`invalid schedule.json: ${message}`);
	}

	const isFacebook = (e: Entry) => "target" in e && e.target === "facebook";
	const schedule = everything.filter((e) => !isFacebook(e));
	const store = await Store.open(env.SOCIAL);
	const { state } = store;
	const stateOf = (entry: Entry) => (state.reels[entry.id] ??= {});
	const ctx: TickContext = { mutated: false, secrets };
	const appSecret = env.META_APP_SECRET?.trim() || undefined;
	const nowIso = new Date(now).toISOString();

	const open = schedule.filter((r) => !state.reels[r.id]?.result);
	let missedChanged = false;
	for (const entry of open.filter((r) => now > Date.parse(r.at) + LATE_LIMIT)) {
		stateOf(entry).result = "missed";
		missedChanged = true;
	}
	const due = open.filter((r) => !stateOf(r).result && now >= Date.parse(r.at) - UPLOAD_LEAD);

	state.lastRun = nowIso;
	// Kept until the next one, so a check hours later still sees what went wrong.
	const failed = (e: unknown) => {
		if (e instanceof StateConflictError) throw e;
		const message = redactError(e, secrets);
		state.lastError = { at: nowIso, message };
		if (isRateLimitOrAuthError(message)) {
			state.igPausedUntil = new Date(now + 30 * MINUTE).toISOString();
		}
		logEvent("error", "ig_error", { error: message });
	};

	const igToken = env.IG_TOKEN?.trim();
	const igPaused = Boolean(state.igPausedUntil && now < Date.parse(state.igPausedUntil));
	let igAccountCheck: { ok: true; id: string } | { ok: false; message: string } | null = null;
	try {
		if (igToken && !igPaused) {
			if (missedChanged) await store.saveIfDirty();
			const step = due.length > 0 ? due : open.filter((r) => !stateOf(r).result && !stateOf(r).test?.result).slice(0, 1);
			if (step.length > 0) {
				try {
					const account = await accountId(igToken, env.IG_USERNAME, appSecret);
					igAccountCheck = { ok: true, id: account };
					for (const entry of step) {
						const run = due.length > 0 ? post : testUpload;
						// One entry's trouble must not hold up another one that is due.
						await run(env, store, entry, stateOf(entry), igToken, account, now, ctx, appSecret).catch(failed);
					}
				} catch (e) {
					if (e instanceof StateConflictError) throw e;
					const message = redactError(e, secrets);
					igAccountCheck = { ok: false, message };
					throw e;
				}
			}
		}
	} catch (e) {
		if (e instanceof StateConflictError) throw e;
		failed(e);
	}

	const igPausedNow = Boolean(state.igPausedUntil && now < Date.parse(state.igPausedUntil));
	const healthDue = !state.igHealth || now - Date.parse(state.igHealth.at) >= 29 * MINUTE;
	if (igToken && !igPaused && ((healthDue && !igPausedNow) || (igAccountCheck && !igAccountCheck.ok))) {
		if (!igAccountCheck) {
			igAccountCheck = await accountId(igToken, env.IG_USERNAME, appSecret).then(
				(id) => ({ ok: true as const, id }),
				(e: unknown) => {
					const message = redactError(e, secrets);
					if (isRateLimitOrAuthError(message)) {
						state.igPausedUntil = new Date(now + 30 * MINUTE).toISOString();
					}
					return { ok: false as const, message };
				},
			);
		}
		state.igHealth = igAccountCheck.ok
			? { at: nowIso, ok: true }
			: { at: nowIso, ok: false, message: igAccountCheck.message };
	}

	try {
		if ((!state.fb?.pausedUntil || now >= Date.parse(state.fb.pausedUntil)) && facebookDue(state, now)) {
			(state.fb ??= {}).checkedAt = nowIso;
			await facebookTick(env, store, everything, now, ctx);
		}
	} catch (e) {
		if (e instanceof StateConflictError) throw e;
		const message = redactError(e, secrets);
		state.fb ??= {};
		state.fb.pausedUntil = new Date(now + 30 * MINUTE).toISOString();
		state.fb.lastError = { at: nowIso, message };
		logEvent("error", "fb_error", { error: message });
	}

	try {
		// Skip insights on ticks that performed IG/FB mutations to stay gentle on subrequest budgets and rate limits.
		if (!ctx.mutated && env.META_READ_TOKEN?.trim() && !(state.fb?.pausedUntil && now < Date.parse(state.fb.pausedUntil))) {
			const next = await insightsStep(env, state.insights, now);
			if (next) state.insights = next;
		}
	} catch (e) {
		if (e instanceof StateConflictError) throw e;
		const message = redactError(e, secrets);
		state.insights = { at: nowIso, ok: false, problems: [message] };
		logEvent("error", "insights_error", { error: message });
	}

	await store.saveIfDirty();
}

/**
 * Facebook posts are scheduled inside Meta days ahead, so nothing there is urgent: look every 30 minutes, not every 5
 * (the list of about 120 scheduled posts took 4 calls each time and helped use up the app's hourly limit on 30 Dec),
 * and not at all while Instagram is posting (Bangkok 18:50 to 20:30). A reel that is mid-upload still moves every run.
 */
function facebookDue(state: State, now: number): boolean {
	if (Object.values(state.reels).some((r) => r.fbVideo && !r.result)) return true;
	// The one-time proofs and the first looks move every run until they are done.
	const fb = state.fb;
	if (!fb?.selfTest?.result || (fb.reelTest && fb.reelTest.attempts > 0 && !fb.reelTest.result)) return true;
	const bangkok = new Date(now + 7 * 3_600_000);
	const minutes = bangkok.getUTCHours() * 60 + bangkok.getUTCMinutes();
	if (minutes >= 18 * 60 + 50 && minutes <= 20 * 60 + 30) return false;
	const last = state.fb?.checkedAt;
	return !last || now - Date.parse(last) >= 25 * MINUTE;
}

/** Facebook schedules by itself: pictures go up unpublished, then one post with a publish time, up to 25 days ahead. */
async function facebookTick(env: Env, store: Store, everything: Entry[], now: number, ctx: TickContext): Promise<void> {
	const token = env.FB_TOKEN?.trim();
	if (!token) return;
	const appSecret = env.META_APP_SECRET?.trim() || undefined;
	const entries = everything.filter((e) => "target" in e && e.target === "facebook");
	const { state } = store;
	const fb = (state.fb ??= {});
	const page = await findPage(token, env.FB_PAGE_NAME, { pageId: env.FB_PAGE_ID, appSecret });
	const secrets = [...ctx.secrets, page.token];
	fb.page = page.name;
	const url = (key: string) => signMediaUrl(env.PUBLIC_URL, key, env.MEDIA_SIGNING_SECRET, now);
	const waiting = await listScheduled(page);
	const mine = new Set(Object.values(state.reels).flatMap((r) => (r.fbPost ? [r.fbPost] : [])));
	// "pairLine" = the caption says the answer is on picture 2, i.e. it is one of the new two-picture posts.
	fb.scheduled = waiting.map((p) => ({
		at: new Date(p.at * 1000).toISOString(),
		pictures: p.pictures,
		kind: p.kind,
		mine: mine.has(p.id),
		pairLine: p.message.includes("ภาพที่ 2"),
	}));

	// One-time proof that this key can schedule and delete, with a far-off post that is removed at once.
	const sample = everything.find((e): e is Pictures => "images" in e);
	// Bumped when the test itself was wrong, so an earlier "failed" does not stand.
	if (fb.selfTest?.v !== SELF_TEST_VERSION) fb.selfTest = { v: SELF_TEST_VERSION, attempts: 0 };
	const t = fb.selfTest;
	if (!t.result && t.attempts < 3 && sample) {
		ctx.mutated = true;
		t.attempts++;
		await store.save();
		const made: string[] = [];
		try {
			const photo = await uploadPhoto(page, await url(sample.images[0]));
			made.push(photo);
			const postId = await schedulePost(page, [photo], "test, please ignore", now + 20 * 86_400_000);
			made.push(postId);
			await remove(page, postId);
			made.splice(made.indexOf(postId), 1);
			// Deleting the post already takes its unpublished picture with it, and Meta then refuses the picture's own delete.
			await remove(page, photo).catch(() => undefined);
			made.splice(0);
			t.result = "ok";
			delete t.leftover;
		} catch (e) {
			if (e instanceof StateConflictError) throw e;
			t.result = t.attempts >= 3 ? "failed" : undefined;
			t.message = redactError(e, secrets);
			if (made.length > 0) t.leftover = made;
		}
		await store.save();
	}

	// Reels are proven the same way before any real one is scheduled, and only one reel moves per run.
	const reels = entries.filter((e): e is Reel => "video" in e);
	const rt = (fb.reelTest ??= { attempts: 0 });
	const sampleReel = reels[0] ?? everything.find((e): e is Reel => "video" in e);
	if (!rt.result && sampleReel) {
		await reelTest(env, store, page, rt, sampleReel, now, ctx, secrets);
	}

	let reelBusy = false;
	let picturesScheduled = 0;
	for (const entry of entries) {
		const s = (state.reels[entry.id] ??= {});
		if (s.result) continue;
		const at = Date.parse(entry.at);
		if (at - now < 12 * MINUTE) {
			s.result = "missed";
			continue;
		}
		if (at - now > 25 * 86_400_000) continue;
		if ("video" in entry) {
			if (rt.result !== "ok" || reelBusy) continue;
			reelBusy = true;
			try {
				if (await advanceReel(env, store, page, s, entry, "SCHEDULED", at, now, ctx, secrets)) s.result = "scheduled";
			} catch (e) {
				if (e instanceof StateConflictError) throw e;
				s.error = redactError(e, secrets);
				if (!s.fbVideo && !s.fbPost && (s.fbUploads ?? 0) >= MAX_UPLOADS) {
					s.result = "failed";
				}
				await store.save();
				logEvent("error", "fb_reel_failed", { id: entry.id, error: s.error });
				if (isRateLimitOrAuthError(s.error)) throw e;
			}
			continue;
		}
		if (t.result !== "ok") continue;
		if (picturesScheduled >= MAX_FB_PICTURES_PER_RUN) continue;
		picturesScheduled++;
		try {
			await scheduleEntry(page, store, entry, s, waiting, at, url, now, ctx);
		} catch (e) {
			if (e instanceof StateConflictError) throw e;
			s.error = redactError(e, secrets);
			await store.save();
			logEvent("error", "fb_picture_failed", { id: entry.id, error: s.error });
			if (isRateLimitOrAuthError(s.error)) throw e;
		}
	}
}

export interface ReelStep {
	fbVideo?: string;
	fbUploadUrl?: string;
	fbUploaded?: boolean;
	fbUploads?: number;
	fbStartedAt?: string;
	fbPost?: string;
	fbCover?: "ok" | "failed";
	fbCoverTries?: number;
	fbCoverError?: string;
}

/** Moves one reel one step on: start and hand over the address, wait until Meta has the file, finish, then the cover. True when all done. */
async function advanceReel(
	env: Env,
	store: Store,
	page: Page,
	s: ReelStep,
	src: { video: string; cover: string; caption: string },
	mode: "DRAFT" | "SCHEDULED",
	at: number,
	now: number,
	ctx: TickContext,
	secrets: readonly (string | undefined)[],
): Promise<boolean> {
	if (!s.fbPost) {
		if (!s.fbVideo) {
			if ((s.fbUploads ?? 0) >= MAX_UPLOADS) throw new Error("reel: too many upload tries");
			ctx.mutated = true;
			s.fbUploads = (s.fbUploads ?? 0) + 1;
			const started = await startReel(page);
			s.fbVideo = started.id;
			s.fbUploadUrl = started.uploadUrl;
			await store.save();
		}
		if (!s.fbUploaded) {
			ctx.mutated = true;
			const videoUrl = await signMediaUrl(env.PUBLIC_URL, src.video, env.MEDIA_SIGNING_SECRET, now);
			await uploadReelFile(page, s.fbUploadUrl as string, videoUrl);
			s.fbUploaded = true;
			delete s.fbUploadUrl;
			await store.save();
			return false;
		}
		const uploadState = await reelUpload(page, s.fbVideo);
		if (uploadState === "waiting") return false;
		if (uploadState === "error") {
			delete s.fbVideo;
			delete s.fbUploadUrl;
			delete s.fbUploaded;
			throw new Error("reel: Facebook could not take the video");
		}
		ctx.mutated = true;
		s.fbStartedAt = new Date(now).toISOString();
		await store.save();
		await finishReel(page, s.fbVideo, mode, src.caption, at);
		s.fbPost = s.fbVideo;
		await store.save();
	}
	if (!s.fbCover && (s.fbCoverTries ?? 0) < 3) {
		ctx.mutated = true;
		s.fbCoverTries = (s.fbCoverTries ?? 0) + 1;
		try {
			const cover = await env.SOCIAL.get(`media/${src.cover}`);
			if (!cover) throw new Error("cover file not found");
			if (cover.size > MAX_COVER_BYTES) {
				await cover.body?.cancel();
				throw new Error(`cover file too large (${cover.size} bytes)`);
			}
			await setCover(page, s.fbVideo as string, await cover.arrayBuffer());
			s.fbCover = "ok";
		} catch (e) {
			if (e instanceof StateConflictError) throw e;
			s.fbCoverError = redactError(e, secrets);
			if (s.fbCoverTries >= 3) s.fbCover = "failed";
		}
		await store.save();
	}
	return Boolean(s.fbCover);
}

/** A draft reel with our cover, then deleted: proves upload, finish, cover and delete before a real reel is scheduled. */
async function reelTest(
	env: Env,
	store: Store,
	page: Page,
	t: NonNullable<FbState["reelTest"]>,
	sample: Reel,
	now: number,
	ctx: TickContext,
	secrets: readonly (string | undefined)[],
): Promise<void> {
	if (t.attempts >= 3 && !t.step) return;
	const step = (t.step ??= {});
	if (!step.fbVideo && !step.fbPost) {
		ctx.mutated = true;
		t.attempts++;
		await store.save();
	}
	try {
		if (!(await advanceReel(env, store, page, step, { ...sample, caption: "test, please ignore" }, "DRAFT", now, now, ctx, secrets))) return;
		ctx.mutated = true;
		await remove(page, step.fbPost as string).catch((e: unknown) => {
			t.leftover = step.fbPost;
			throw e;
		});
		t.cover = step.fbCover;
		t.message = step.fbCoverError;
		t.result = "ok";
		delete t.step;
		delete t.leftover;
	} catch (e) {
		if (e instanceof StateConflictError) throw e;
		t.message = redactError(e, secrets);
		if (step.fbPost) t.leftover = step.fbPost;
		delete t.step;
		if (t.attempts >= 3) t.result = "failed";
		// A failed try is not repeated at once.
		(store.state.fb ??= {}).pausedUntil = new Date(now + 30 * MINUTE).toISOString();
	}
	await store.save();
}

async function scheduleEntry(
	page: Page,
	store: Store,
	entry: Pictures,
	s: EntryState,
	waiting: { id: string; at: number; message: string }[],
	at: number,
	url: (key: string) => Promise<string>,
	now: number,
	ctx: TickContext,
): Promise<void> {
	if (s.fbStartedAt && !s.fbPost) {
		// An earlier run may have scheduled it without hearing back: adopt that post instead of making a second one.
		const same = waiting.find((p) => p.at === Math.floor(at / 1000) && p.message.trim() === entry.caption.trim());
		if (same) s.fbPost = same.id;
	}
	if (!s.fbPost) {
		ctx.mutated = true;
		if (!s.pictures) {
			const urls = await Promise.all(entry.images.map((key) => url(key)));
			s.pictures = await Promise.all(urls.map((imageUrl) => uploadPhoto(page, imageUrl)));
		}
		s.fbStartedAt = new Date(now).toISOString();
		await store.save();
		s.fbPost = await schedulePost(page, s.pictures, entry.caption, at);
	}
	s.result = "scheduled";
	await store.save();
}

/** Takes the upload one step further. Pictures need two steps: each picture, then the post that joins them. */
async function upload(
	env: Env,
	entry: Entry,
	u: Upload,
	token: string,
	account: string,
	now: number,
	ctx: TickContext,
	appSecret?: string,
): Promise<void> {
	const url = (key: string) => signMediaUrl(env.PUBLIC_URL, key, env.MEDIA_SIGNING_SECRET, now);
	if ("video" in entry) {
		ctx.mutated = true;
		const [videoUrl, coverUrl] = await Promise.all([url(entry.video), url(entry.cover)]);
		u.container = await createReel(token, account, { videoUrl, coverUrl, caption: entry.caption }, appSecret);
	} else if (!u.pictures) {
		ctx.mutated = true;
		const urls = await Promise.all(entry.images.map((key) => url(key)));
		u.pictures = await Promise.all(urls.map((imageUrl) => createPicture(token, account, imageUrl, appSecret)));
	} else {
		const states = await Promise.all(u.pictures.map((id) => containerStatus(token, id, appSecret)));
		const bad = states.find((s) => s !== "FINISHED" && s !== "IN_PROGRESS");
		if (bad) {
			delete u.pictures;
			throw new Error(`${entry.id}: picture upload ${bad}`);
		}
		if (states.every((s) => s === "FINISHED")) {
			ctx.mutated = true;
			u.container = await createCarousel(token, account, u.pictures, entry.caption, appSecret);
		}
	}
}

/** Read only: is this entry already live? A publish call can go through while its answer is lost. */
async function findLive(token: string, account: string, entry: Entry, appSecret?: string) {
	const from = Date.parse(entry.at) - 10 * MINUTE;
	const to = Date.parse(entry.at) + LATE_LIMIT + 30 * MINUTE;
	const same = (a?: string) => (a ?? "").trim() === entry.caption.trim();
	// Time, kind and the whole caption must all match, so an unrelated recent post never counts as this one.
	return (await newestMedia(token, account, appSecret)).find((m) => {
		const t = Date.parse(m.timestamp);
		const kind = "video" in entry ? m.media_product_type === "REELS" : m.media_type === "CAROUSEL_ALBUM";
		return t >= from && t <= to && kind && same(m.caption);
	});
}

async function post(
	env: Env,
	store: Store,
	entry: Entry,
	s: EntryState,
	token: string,
	account: string,
	now: number,
	ctx: TickContext,
	appSecret?: string,
) {
	if (!s.container && s.recheck) {
		const live = await findLive(token, account, entry, appSecret);
		if (live) {
			s.result = "published";
			s.permalink = live.permalink;
			s.error = "already live when the retry looked; not posted again";
			await store.save();
			return;
		}
		delete s.recheck;
		await store.save();
	}
	if (!s.container) {
		await upload(env, entry, s, token, account, now, ctx, appSecret);
		if (s.container) s.uploads = (s.uploads ?? 0) + 1;
		await store.save();
		return;
	}
	const status = await containerStatus(token, s.container, appSecret);
	if (status === "PUBLISHED") {
		// An earlier run published it but did not hear back.
		s.result = "published";
		return;
	}
	if (status === "ERROR" || status === "EXPIRED") {
		// After a publish call the post may be live, so a new upload could post it twice: stop.
		const reason = await containerReason(token, s.container, appSecret);
		const publishing = Boolean(s.publishStartedAt);
		if (publishing) {
			// The publish call may have gone through with its answer lost; Meta then shows the container as ERROR.
			const live = await findLive(token, account, entry, appSecret);
			if (live) {
				s.result = "published";
				s.permalink = live.permalink;
				s.error = redactError(`live although the container read ${status} (${reason})`, ctx.secrets);
				await store.save();
				return;
			}
		}
		if (publishing || (s.uploads ?? 0) >= MAX_UPLOADS) s.result = "failed";
		else {
			delete s.container;
			delete s.pictures;
		}
		s.error = redactError(`${status} after ${s.uploads ?? 0} upload(s)${publishing ? ", publish had started" : ""}: ${reason}`, ctx.secrets);
		throw new Error(`${entry.id}: upload ${status} (${reason})`);
	}
	if (status !== "FINISHED" || now < Date.parse(entry.at)) return;

	if (s.publishStartedAt) {
		const live = await findLive(token, account, entry, appSecret);
		if (live) {
			s.result = "published";
			s.permalink = live.permalink;
			s.error = "live already; not published a second time";
			await store.save();
			return;
		}
		// Meta's list can lag behind a post that just went out: wait before trying a second publish.
		if (now - Date.parse(s.publishStartedAt) < 5 * MINUTE) return;
	}
	ctx.mutated = true;
	s.publishStartedAt = new Date(now).toISOString();
	await store.save();
	try {
		s.mediaId = await publish(token, account, s.container, appSecret);
	} catch (e) {
		if (e instanceof StateConflictError) throw e;
		s.error = redactError(`publish: ${e instanceof Error ? e.message : String(e)}`, ctx.secrets);
		await store.save();
		throw e;
	}
	s.result = "published";
	await store.save();

	const live = await readBack(token, s.mediaId, appSecret);
	s.permalink = live.permalink;
	s.captionOk = (live.caption ?? "").trim() === entry.caption.trim();
}

async function testUpload(
	env: Env,
	store: Store,
	entry: Entry,
	s: EntryState,
	token: string,
	account: string,
	now: number,
	ctx: TickContext,
	appSecret?: string,
) {
	s.test ??= {};
	if (!s.test.container) {
		await upload(env, entry, s.test, token, account, now, ctx, appSecret);
		await store.save();
		return;
	}
	const status = await containerStatus(token, s.test.container, appSecret);
	if (status === "FINISHED") s.test.result = "ok";
	else if (status !== "IN_PROGRESS") {
		s.test.result = "failed";
		throw new Error(`${entry.id}: test upload ${status}`);
	}
}
