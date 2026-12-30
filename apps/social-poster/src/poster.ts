import type { Env } from "./env";
import { type InsightsState, insightsStep } from "./insights";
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
import { accountId, containerReason, newestMedia, containerStatus, createCarousel, createPicture, createReel, publish, readBack } from "./instagram";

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
const SELF_TEST_VERSION = 2;

class Store {
	private constructor(
		private readonly bucket: R2Bucket,
		readonly state: State,
		private etag: string | null,
	) {}

	static async open(bucket: R2Bucket): Promise<Store> {
		const object = await bucket.get(STATE_KEY);
		return new Store(bucket, object ? await object.json<State>() : { reels: {} }, object?.etag ?? null);
	}

	/** Saves only if no other run changed the state since it was read; otherwise this run stops. */
	async save(): Promise<void> {
		const saved = await this.bucket.put(
			STATE_KEY,
			JSON.stringify(this.state),
			this.etag ? { onlyIf: { etagMatches: this.etag } } : undefined,
		);
		if (!saved) throw new Error("another run changed the state");
		this.etag = saved.etag;
	}
}

export async function readState(env: Env): Promise<State> {
	return (await Store.open(env.SOCIAL)).state;
}

/** One cron run: moves the due entries one step forward, or tests one future file when none is due. */
export async function tick(env: Env, now: number): Promise<void> {
	const everything = await (await env.SOCIAL.get("schedule.json"))?.json<Entry[]>();
	if (!everything) return;
	const isFacebook = (e: Entry) => "target" in e && e.target === "facebook";
	const schedule = everything.filter((e) => !isFacebook(e));
	const store = await Store.open(env.SOCIAL);
	const { state } = store;
	const stateOf = (entry: Entry) => (state.reels[entry.id] ??= {});

	const open = schedule.filter((r) => !state.reels[r.id]?.result);
	for (const entry of open.filter((r) => now > Date.parse(r.at) + LATE_LIMIT)) stateOf(entry).result = "missed";
	const due = open.filter((r) => !stateOf(r).result && now >= Date.parse(r.at) - UPLOAD_LEAD);

	state.lastRun = new Date(now).toISOString();
	// Kept until the next one, so a check hours later still sees what went wrong.
	const failed = (e: unknown) => {
		const message = e instanceof Error ? e.message : String(e);
		state.lastError = { at: new Date(now).toISOString(), message };
		console.error("social poster", message);
	};
	try {
		const token = env.IG_TOKEN?.trim();
		if (token) {
			await store.save();
			const step = due.length > 0 ? due : open.filter((r) => !stateOf(r).result && !stateOf(r).test?.result).slice(0, 1);
			if (step.length > 0) {
				const account = await accountId(token, env.IG_USERNAME);
				for (const entry of step) {
					const run = due.length > 0 ? post : testUpload;
					// One entry's trouble must not hold up another one that is due.
					await run(env, store, entry, stateOf(entry), token, account, now).catch(failed);
				}
			}
		}
	} catch (e) {
		failed(e);
	}
	const igToken = env.IG_TOKEN?.trim();
	if (igToken && (!state.igHealth || now - Date.parse(state.igHealth.at) >= 29 * MINUTE)) {
		const at = new Date(now).toISOString();
		state.igHealth = await accountId(igToken, env.IG_USERNAME).then(
			() => ({ at, ok: true }),
			(e: unknown) => ({ at, ok: false, message: e instanceof Error ? e.message : String(e) }),
		);
	}
	try {
		if ((!state.fb?.pausedUntil || now >= Date.parse(state.fb.pausedUntil)) && facebookDue(state, now)) {
			(state.fb ??= {}).checkedAt = new Date(now).toISOString();
			await facebookTick(env, store, everything.filter(isFacebook), now);
		}
	} catch (e) {
		state.fb ??= {};
		state.fb.pausedUntil = new Date(now + 30 * MINUTE).toISOString();
		state.fb.lastError = { at: new Date(now).toISOString(), message: e instanceof Error ? e.message : String(e) };
		console.error("social poster facebook", state.fb.lastError.message);
	}
	try {
		// A few reads per run, so Meta is asked gently and a run never makes too many outside calls.
		if (env.META_READ_TOKEN?.trim() && !(state.fb?.pausedUntil && now < Date.parse(state.fb.pausedUntil))) {
			const next = await insightsStep(env, state.insights, now);
			if (next) state.insights = next;
		}
	} catch (e) {
		state.insights = { at: new Date(now).toISOString(), ok: false, problems: [e instanceof Error ? e.message : String(e)] };
		(state.fb ??= {}).pausedUntil = new Date(now + 30 * MINUTE).toISOString();
	}
	await store.save();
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
async function facebookTick(env: Env, store: Store, entries: Entry[], now: number): Promise<void> {
	const token = env.FB_TOKEN?.trim();
	if (!token) return;
	const { state } = store;
	const fb = (state.fb ??= {});
	const page = await findPage(token, env.FB_PAGE_NAME);
	fb.page = page.name;
	const url = (key: string) => `${env.PUBLIC_URL}/media/${key}`;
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
	const sample = (await (await env.SOCIAL.get("schedule.json"))?.json<Entry[]>())?.find((e): e is Pictures => "images" in e);
	// Bumped when the test itself was wrong, so an earlier "failed" does not stand.
	if (fb.selfTest?.v !== SELF_TEST_VERSION) fb.selfTest = { v: SELF_TEST_VERSION, attempts: 0 };
	const t = fb.selfTest;
	if (!t.result && t.attempts < 3 && sample) {
		t.attempts++;
		await store.save();
		const made: string[] = [];
		try {
			const photo = await uploadPhoto(page, url(sample.images[0]));
			made.push(photo);
			const post = await schedulePost(page, [photo], "test, please ignore", now + 20 * 86_400_000);
			made.push(post);
			await remove(page, post);
			made.splice(made.indexOf(post), 1);
			// Deleting the post already takes its unpublished picture with it, and Meta then refuses the picture's own delete.
			await remove(page, photo).catch(() => undefined);
			made.splice(0);
			t.result = "ok";
			delete t.leftover;
		} catch (e) {
			t.result = t.attempts >= 3 ? "failed" : undefined;
			t.message = e instanceof Error ? e.message : String(e);
			if (made.length > 0) t.leftover = made;
		}
		await store.save();
	}

	// Reels are proven the same way before any real one is scheduled, and only one reel moves per run.
	const reels = entries.filter((e): e is Reel => "video" in e);
	const rt = (fb.reelTest ??= { attempts: 0 });
	const sampleReel = reels[0] ?? (await (await env.SOCIAL.get("schedule.json"))?.json<Entry[]>())?.find((e): e is Reel => "video" in e);
	if (!rt.result && sampleReel) {
		await reelTest(env, store, page, rt, sampleReel, now);
	}
	let reelBusy = false;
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
			if (await advanceReel(env, store, page, s, entry, "SCHEDULED", at, now)) s.result = "scheduled";
			continue;
		}
		if (t.result !== "ok") continue;
		await scheduleEntry(page, store, entry, s, waiting, at, url);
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
): Promise<boolean> {
	const url = (key: string) => `${env.PUBLIC_URL}/media/${key}`;
	if (!s.fbPost) {
		if (!s.fbVideo) {
			if ((s.fbUploads ?? 0) >= MAX_UPLOADS) throw new Error("reel: too many upload tries");
			s.fbUploads = (s.fbUploads ?? 0) + 1;
			const started = await startReel(page);
			s.fbVideo = started.id;
			s.fbUploadUrl = started.uploadUrl;
			await store.save();
		}
		if (!s.fbUploaded) {
			await uploadReelFile(page, s.fbUploadUrl as string, url(src.video));
			s.fbUploaded = true;
			await store.save();
			return false;
		}
		const upload = await reelUpload(page, s.fbVideo);
		if (upload === "waiting") return false;
		if (upload === "error") {
			delete s.fbVideo;
			delete s.fbUploadUrl;
			delete s.fbUploaded;
			throw new Error("reel: Facebook could not take the video");
		}
		s.fbStartedAt = new Date(now).toISOString();
		await store.save();
		await finishReel(page, s.fbVideo, mode, src.caption, at);
		s.fbPost = s.fbVideo;
		await store.save();
	}
	if (!s.fbCover && (s.fbCoverTries ?? 0) < 3) {
		s.fbCoverTries = (s.fbCoverTries ?? 0) + 1;
		try {
			const cover = await env.SOCIAL.get(`media/${src.cover}`);
			if (!cover) throw new Error("cover file not found");
			await setCover(page, s.fbVideo as string, await cover.arrayBuffer());
			s.fbCover = "ok";
		} catch (e) {
			s.fbCoverError = e instanceof Error ? e.message : String(e);
			if (s.fbCoverTries >= 3) s.fbCover = "failed";
		}
		await store.save();
	}
	return Boolean(s.fbCover);
}

/** A draft reel with our cover, then deleted: proves upload, finish, cover and delete before a real reel is scheduled. */
async function reelTest(env: Env, store: Store, page: Page, t: NonNullable<FbState["reelTest"]>, sample: Reel, now: number): Promise<void> {
	if (t.attempts >= 3 && !t.step) return;
	const step = (t.step ??= {});
	if (!step.fbVideo && !step.fbPost) {
		t.attempts++;
		await store.save();
	}
	try {
		if (!(await advanceReel(env, store, page, step, { ...sample, caption: "test, please ignore" }, "DRAFT", now, now))) return;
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
		t.message = e instanceof Error ? e.message : String(e);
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
	url: (key: string) => string,
): Promise<void> {
	if (s.fbStartedAt && !s.fbPost) {
		// An earlier run may have scheduled it without hearing back: adopt that post instead of making a second one.
		const same = waiting.find((p) => p.at === Math.floor(at / 1000) && p.message.trim() === entry.caption.trim());
		if (same) s.fbPost = same.id;
	}
	if (!s.fbPost) {
		s.pictures ??= await Promise.all(entry.images.map((key) => uploadPhoto(page, url(key))));
		await store.save();
		s.fbStartedAt = new Date().toISOString();
		await store.save();
		s.fbPost = await schedulePost(page, s.pictures, entry.caption, at);
	}
	s.result = "scheduled";
	await store.save();
}

/** Takes the upload one step further. Pictures need two steps: each picture, then the post that joins them. */
async function upload(env: Env, entry: Entry, u: Upload, token: string, account: string): Promise<void> {
	const url = (key: string) => `${env.PUBLIC_URL}/media/${key}`;
	if ("video" in entry) {
		u.container = await createReel(token, account, {
			videoUrl: url(entry.video),
			coverUrl: url(entry.cover),
			caption: entry.caption,
		});
	} else if (!u.pictures) {
		u.pictures = await Promise.all(entry.images.map((key) => createPicture(token, account, url(key))));
	} else {
		const states = await Promise.all(u.pictures.map((id) => containerStatus(token, id)));
		const bad = states.find((s) => s !== "FINISHED" && s !== "IN_PROGRESS");
		if (bad) {
			delete u.pictures;
			throw new Error(`${entry.id}: picture upload ${bad}`);
		}
		if (states.every((s) => s === "FINISHED")) {
			u.container = await createCarousel(token, account, u.pictures, entry.caption);
		}
	}
}

/** Read only: is this entry already live? A publish call can go through while its answer is lost. */
async function findLive(token: string, account: string, entry: Entry) {
	const from = Date.parse(entry.at) - 10 * MINUTE;
	const to = Date.parse(entry.at) + LATE_LIMIT + 30 * MINUTE;
	const same = (a?: string) => (a ?? "").trim() === entry.caption.trim();
	// Time, kind and the whole caption must all match, so an unrelated recent post never counts as this one.
	return (await newestMedia(token, account)).find((m) => {
		const t = Date.parse(m.timestamp);
		const kind = "video" in entry ? m.media_product_type === "REELS" : m.media_type === "CAROUSEL_ALBUM";
		return t >= from && t <= to && kind && same(m.caption);
	});
}

async function post(env: Env, store: Store, entry: Entry, s: EntryState, token: string, account: string, now: number) {
	if (!s.container && s.recheck) {
		const live = await findLive(token, account, entry);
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
		await upload(env, entry, s, token, account);
		if (s.container) s.uploads = (s.uploads ?? 0) + 1;
		await store.save();
		return;
	}
	const status = await containerStatus(token, s.container);
	if (status === "PUBLISHED") {
		// An earlier run published it but did not hear back.
		s.result = "published";
		return;
	}
	if (status === "ERROR" || status === "EXPIRED") {
		// After a publish call the post may be live, so a new upload could post it twice: stop.
		const reason = await containerReason(token, s.container);
		const publishing = Boolean(s.publishStartedAt);
		if (publishing) {
			// The publish call may have gone through with its answer lost; Meta then shows the container as ERROR.
			const live = await findLive(token, account, entry);
			if (live) {
				s.result = "published";
				s.permalink = live.permalink;
				s.error = `live although the container read ${status} (${reason})`;
				await store.save();
				return;
			}
		}
		if (publishing || (s.uploads ?? 0) >= MAX_UPLOADS) s.result = "failed";
		else {
			delete s.container;
			delete s.pictures;
		}
		s.error = `${status} after ${s.uploads ?? 0} upload(s)${publishing ? ", publish had started" : ""}: ${reason}`;
		throw new Error(`${entry.id}: upload ${status} (${reason})`);
	}
	if (status !== "FINISHED" || now < Date.parse(entry.at)) return;

	if (s.publishStartedAt) {
		const live = await findLive(token, account, entry);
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
	s.publishStartedAt = new Date(now).toISOString();
	await store.save();
	try {
		s.mediaId = await publish(token, account, s.container);
	} catch (e) {
		s.error = `publish: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300);
		await store.save();
		throw e;
	}
	s.result = "published";
	await store.save();

	const live = await readBack(token, s.mediaId);
	s.permalink = live.permalink;
	s.captionOk = (live.caption ?? "").trim() === entry.caption.trim();
}

async function testUpload(env: Env, store: Store, entry: Entry, s: EntryState, token: string, account: string) {
	s.test ??= {};
	if (!s.test.container) {
		await upload(env, entry, s.test, token, account);
		await store.save();
		return;
	}
	const status = await containerStatus(token, s.test.container);
	if (status === "FINISHED") s.test.result = "ok";
	else if (status !== "IN_PROGRESS") {
		s.test.result = "failed";
		throw new Error(`${entry.id}: test upload ${status}`);
	}
}
