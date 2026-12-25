import type {
	AnswerInput,
	AttemptKind,
	AttemptRequest,
	Catalog,
	ExamInfo,
	KeyedPack,
	KeyedQuestion,
	MeResponse,
	ProgressSummary,
	UnitInfo,
} from "@beeready/shared";
import { exports } from "cloudflare:workers";
import { expect } from "vitest";

import type { WeeklyLeaderboard } from "../src/leaderboard-do";
import type { UserProgress } from "../src/progress-do";
import catalogJson from "../../app/public/packs/catalog.v1.json";
import analyticJson from "../../../content/packs/ocsc-a/analytic.v2.json";
import civilJson from "../../../content/packs/ocsc-a/civil.v2.json";
import englishJson from "../../../content/packs/ocsc-a/english.v2.json";
import mock1Json from "../../../content/packs/ocsc-a/mock-1.v2.json";

/** BETTER_AUTH_URL in the "test" mode of cloudflare.config.ts. */
export const ORIGIN = "http://localhost";
export const EXAM_ID = "ocsc-a-bachelor";

/**
 * A user's UserProgress object, through the same `exports` entry the Worker uses (ctx.exports).
 * The generated Cloudflare.Exports type cannot infer the entry module, so it is cast here as in
 * src/index.ts.
 */
export function userProgress(userId: string): DurableObjectStub<UserProgress> {
	return (exports.UserProgress as unknown as DurableObjectNamespace<UserProgress>).getByName(userId);
}

/** A week's WeeklyLeaderboard object ("2026-W50"), through ctx.exports like the Worker. */
export function leaderboard(week: string): DurableObjectStub<WeeklyLeaderboard> {
	return (exports.WeeklyLeaderboard as unknown as DurableObjectNamespace<WeeklyLeaderboard>).getByName(week);
}

// ---- content: answers come from the source pack JSON (content/packs), not from the Worker's key ----

export const catalog = catalogJson as unknown as Catalog;
export const exam: ExamInfo = catalog.exams.find((e) => e.id === EXAM_ID)!;
export const mock1Pack = mock1Json as unknown as KeyedPack;
export const practicePacks = [analyticJson, englishJson, civilJson] as unknown as KeyedPack[];

const questions = new Map<string, KeyedQuestion>(
	[...practicePacks, mock1Pack].flatMap((p) => p.questions.map((q) => [q.id, q] as const)),
);

export function question(id: string): KeyedQuestion {
	const q = questions.get(id);
	if (!q) throw new Error(`question ${id} is not in the packs`);
	return q;
}

export function unit(unitId: string): UnitInfo {
	for (const s of exam.subjects ?? []) {
		const u = s.units.find((x) => x.id === unitId);
		if (u) return u;
	}
	throw new Error(`unit ${unitId} is not in the catalog`);
}

/** Answers for `ids`: the right choice, except a wrong one for the IDs in `wrong`. */
export function answersFor(ids: readonly string[], wrong: ReadonlySet<string> = new Set()): AnswerInput[] {
	return ids.map((id) => {
		const q = question(id);
		const choice = wrong.has(id) ? (q.answerIndex + 1) % q.choices.length : q.answerIndex;
		return { questionId: id, choice, timeMs: 5_000 };
	});
}

export function attempt(
	kind: AttemptKind,
	setId: string,
	answers: AnswerInput[],
	extra: Partial<AttemptRequest> = {},
): AttemptRequest {
	const finishedAt = Date.now();
	return {
		id: crypto.randomUUID(),
		kind,
		examId: EXAM_ID,
		setId,
		startedAt: finishedAt - 60_000,
		finishedAt,
		answers,
		...extra,
	};
}

// ---- HTTP client with a cookie jar ---------------------------------------------------------------

export interface JsonResponse<T = any> {
	status: number;
	body: T;
	headers: Headers;
}

interface RequestOptions {
	/** Origin header; null sends none. Defaults to the app's own origin, except on GET. */
	origin?: string | null;
	/** Raw body (sent as-is instead of JSON). */
	raw?: string | Uint8Array | ArrayBuffer;
	/** Extra request headers, e.g. cf-connecting-ip (the client IP that Cloudflare adds). */
	headers?: Record<string, string>;
}

/** One browser: keeps the cookies the Worker sets and sends them back. */
export class Client {
	readonly cookies = new Map<string, string>();

	async request<T = any>(method: string, path: string, body?: unknown, opts: RequestOptions = {}): Promise<JsonResponse<T>> {
		const headers = new Headers();
		if (body !== undefined || opts.raw !== undefined) headers.set("content-type", "application/json");
		if (this.cookies.size > 0) headers.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
		for (const [k, v] of Object.entries(opts.headers ?? {})) headers.set(k, v);
		// Like a browser's fetch(): Origin on everything but GET, unless the test sets one.
		const origin = opts.origin !== undefined ? opts.origin : method === "GET" ? null : ORIGIN;
		if (origin) headers.set("origin", origin);
		for (const [k, v] of Object.entries(opts.headers ?? {})) headers.set(k, v);
		const res = await exports.default!.fetch(
			new Request(`${ORIGIN}${path}`, {
				method,
				headers,
				body: (opts.raw ?? (body === undefined ? undefined : JSON.stringify(body))) as BodyInit | undefined,
			}),
		);
		this.storeCookies(res.headers);
		const text = await res.text();
		let parsed: unknown = text;
		try {
			parsed = text ? JSON.parse(text) : null;
		} catch {
			// not JSON; keep the text
		}
		return { status: res.status, body: parsed as T, headers: res.headers };
	}

	get<T = any>(path: string, opts?: RequestOptions) {
		return this.request<T>("GET", path, undefined, opts);
	}
	post<T = any>(path: string, body?: unknown, opts?: RequestOptions) {
		return this.request<T>("POST", path, body, opts);
	}
	put<T = any>(path: string, body?: unknown, opts?: RequestOptions) {
		return this.request<T>("PUT", path, body, opts);
	}

	async me(): Promise<NonNullable<MeResponse["user"]>> {
		const res = await this.get<MeResponse>("/api/me");
		expect(res.status).toBe(200);
		expect(res.body.user).not.toBeNull();
		return res.body.user!;
	}

	async progress(): Promise<ProgressSummary> {
		const res = await this.get<ProgressSummary>("/api/progress");
		expect(res.status).toBe(200);
		return res.body;
	}

	async record(a: AttemptRequest) {
		const res = await this.post("/api/attempts", a);
		expect(res.status, JSON.stringify(res.body)).toBe(201);
		return res.body;
	}

	private storeCookies(headers: Headers) {
		for (const line of headers.getSetCookie()) {
			const [pair = "", ...attrs] = line.split(";");
			const eq = pair.indexOf("=");
			if (eq <= 0) continue;
			const name = pair.slice(0, eq).trim();
			const value = pair.slice(eq + 1).trim();
			const expired = value === "" || attrs.some((a) => /^\s*max-age\s*=\s*0\s*$/i.test(a));
			if (expired) this.cookies.delete(name);
			else this.cookies.set(name, value);
		}
	}
}

/** A new guest: POST /api/auth/sign-in/anonymous, cookies kept in the returned client. */
export async function signInGuest(): Promise<Client> {
	const client = new Client();
	const res = await client.post("/api/auth/sign-in/anonymous");
	expect(res.status, JSON.stringify(res.body)).toBe(200);
	return client;
}

/**
 * Runs a rate-limit test so that every request it counts falls in one window of the local limiter.
 * Miniflare's simple rate limiter counts in fixed windows aligned to the wall clock
 * (floor(now / period)), so a test that crosses a boundary (likely on a slow runner) starts counting
 * from zero partway through, and the request that should be over the limit gets 200. When the window
 * changed while the body ran, it runs once more; `body` must sign in new users, so it starts from
 * zero. A failure within one window is a real failure.
 */
export async function inOneRateLimitWindow(periodSeconds: number, body: () => Promise<void>): Promise<void> {
	// The isolate's clock moves on I/O: read before the first request and after the last response,
	// these bracket the times at which the limiter counted.
	const window = () => Math.floor(Date.now() / (periodSeconds * 1000));
	for (let run = 1; ; run++) {
		const start = window();
		try {
			await body();
			return;
		} catch (error) {
			if (run > 1 || window() === start) throw error;
		}
	}
}

export const validProfile = {
	examId: EXAM_ID,
	examDate: "2027-03-01",
	startMode: "scratch",
	dailyGoal: 20,
} as const;
