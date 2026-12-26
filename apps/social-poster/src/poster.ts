import type { Env } from "./env";
import { account, containerStatus, createReel, publish, readBack } from "./instagram";
import { currentToken } from "./token";

/** One entry of schedule.json, written when a batch of reels is uploaded (README.md). */
export interface Reel {
	/** The posting day, e.g. "2026-12-29". */
	id: string;
	/** Posting time with its offset, e.g. "2026-12-29T19:00:00+07:00". */
	at: string;
	/** Keys under media/ in the bucket; each starts with a random part, so nobody can guess it. */
	video: string;
	cover: string;
	caption: string;
}

interface ReelState {
	/** Instagram's upload of the video, not visible to anyone until it is published. */
	container?: string;
	uploads?: number;
	/** Set just before the publish call: from here on, no second upload is ever made. */
	publishStartedAt?: string;
	result?: "published" | "missed" | "failed";
	mediaId?: string;
	permalink?: string;
	/** Whether the live caption equals the planned one. */
	captionOk?: boolean;
	/** The early test upload that proves Instagram accepts the file. It is never published. */
	test?: { container?: string; result?: "ok" | "failed" };
}

export interface State {
	reels: Record<string, ReelState>;
	lastRun?: string;
	lastError?: { at: string; message: string };
	tokenExpiresAt?: string | null;
}

const STATE_KEY = "state.json";
const MINUTE = 60_000;
/** Instagram needs a minute or so to process a video; upload this long before the posting time. */
const UPLOAD_LEAD = 20 * MINUTE;
/** After this, a reel is marked missed rather than posted at an odd hour. */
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

/** One cron run: moves the due reel one step forward, or tests one future file when none is due. */
export async function tick(env: Env, now: number): Promise<void> {
	const schedule = await (await env.SOCIAL.get("schedule.json"))?.json<Reel[]>();
	if (!schedule) return;
	const store = await Store.open(env.SOCIAL);
	const { state } = store;
	const stateOf = (reel: Reel) => (state.reels[reel.id] ??= {});

	const open = schedule.filter((r) => !state.reels[r.id]?.result);
	for (const reel of open.filter((r) => now > Date.parse(r.at) + LATE_LIMIT)) stateOf(reel).result = "missed";
	const due = open.filter((r) => !stateOf(r).result && now >= Date.parse(r.at) - UPLOAD_LEAD);

	state.lastRun = new Date(now).toISOString();
	try {
		const current = await currentToken(env, now);
		if (current) {
			state.tokenExpiresAt = current.expiresAt ? new Date(current.expiresAt).toISOString() : null;
			await store.save();
			const step = due.length > 0 ? due : open.filter((r) => !stateOf(r).result && !stateOf(r).test?.result).slice(0, 1);
			if (step.length > 0) {
				const me = await account(current.token);
				if (me.username !== env.IG_USERNAME) throw new Error("the token belongs to another Instagram account");
				for (const reel of step) {
					const run = due.length > 0 ? post : testUpload;
					await run(env, store, reel, stateOf(reel), current.token, me.id, now);
				}
			}
		}
	} catch (e) {
		// Kept until the next one, so a check hours later still sees what went wrong.
		const message = e instanceof Error ? e.message : String(e);
		state.lastError = { at: new Date(now).toISOString(), message };
		console.error("social poster", message);
	}
	await store.save();
}

function upload(env: Env, reel: Reel, token: string, accountId: string): Promise<string> {
	const url = (key: string) => `${env.PUBLIC_URL}/media/${key}`;
	return createReel(token, accountId, { videoUrl: url(reel.video), coverUrl: url(reel.cover), caption: reel.caption });
}

async function post(env: Env, store: Store, reel: Reel, s: ReelState, token: string, accountId: string, now: number) {
	if (!s.container) {
		s.container = await upload(env, reel, token, accountId);
		s.uploads = (s.uploads ?? 0) + 1;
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
		// After a publish call the reel may be live, so a new upload could post it twice: stop.
		if (s.publishStartedAt || (s.uploads ?? 0) >= MAX_UPLOADS) s.result = "failed";
		else delete s.container;
		throw new Error(`reel ${reel.id}: upload ${status}`);
	}
	if (status !== "FINISHED" || now < Date.parse(reel.at)) return;

	s.publishStartedAt = new Date(now).toISOString();
	await store.save();
	s.mediaId = await publish(token, accountId, s.container);
	s.result = "published";
	await store.save();

	const live = await readBack(token, s.mediaId);
	s.permalink = live.permalink;
	s.captionOk = (live.caption ?? "").trim() === reel.caption.trim();
}

async function testUpload(env: Env, store: Store, reel: Reel, s: ReelState, token: string, accountId: string) {
	s.test ??= {};
	if (!s.test.container) {
		s.test.container = await upload(env, reel, token, accountId);
		await store.save();
		return;
	}
	const status = await containerStatus(token, s.test.container);
	if (status === "FINISHED") s.test.result = "ok";
	else if (status !== "IN_PROGRESS") {
		s.test.result = "failed";
		throw new Error(`reel ${reel.id}: test upload ${status}`);
	}
}
