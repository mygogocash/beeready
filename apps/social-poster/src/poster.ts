import type { Env } from "./env";
import { accountId, containerStatus, createCarousel, createPicture, createReel, publish, readBack } from "./instagram";

interface Planned {
	/** Unique and never reused, e.g. "2026-12-29" for that day's reel, "2026-12-29-trick" for its pictures. */
	id: string;
	/** Posting time with its offset, e.g. "2026-12-29T19:00:00+07:00". */
	at: string;
	caption: string;
}

/** Media are keys under media/ in the bucket; each starts with a random part, so nobody can guess it. */
export interface Reel extends Planned {
	video: string;
	cover: string;
}

/** Several pictures in one post: JPEG, all the same shape, in the order people swipe them. */
export interface Pictures extends Planned {
	images: string[];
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
	result?: "published" | "missed" | "failed";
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
}

const STATE_KEY = "state.json";
const MINUTE = 60_000;
/** Instagram needs a minute or so to process a video; upload this long before the posting time. */
const UPLOAD_LEAD = 20 * MINUTE;
/** After this, an entry is marked missed rather than posted at an odd hour. */
const LATE_LIMIT = 120 * MINUTE;
const MAX_UPLOADS = 4;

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
	const schedule = await (await env.SOCIAL.get("schedule.json"))?.json<Entry[]>();
	if (!schedule) return;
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

async function post(env: Env, store: Store, entry: Entry, s: EntryState, token: string, account: string, now: number) {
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
		if (s.publishStartedAt || (s.uploads ?? 0) >= MAX_UPLOADS) s.result = "failed";
		else {
			delete s.container;
			delete s.pictures;
		}
		throw new Error(`${entry.id}: upload ${status}`);
	}
	if (status !== "FINISHED" || now < Date.parse(entry.at)) return;

	s.publishStartedAt = new Date(now).toISOString();
	await store.save();
	s.mediaId = await publish(token, account, s.container);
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
