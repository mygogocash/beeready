import type { FeaturesResponse, KeyedQuestion, TutorKind, TutorResponse } from "@beeready/shared";
import { createExecutionContext, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { questionContext } from "../src/content";
import type { Env } from "../src/env";
import worker from "../src/index";
import { PROMPT_VERSION, TUTOR_MODEL, buildTutorPrompt, cleanTutorText } from "../src/tutor";
import { TutorGenerator } from "../src/tutor-do";
import { type FakeGoogle, GOOGLE_CERTS_URL, createFakeGoogle, signGoogleIdToken } from "./google";
import {
	Client,
	attempt,
	answersFor,
	mock1Pack,
	practicePacks,
	question,
	signInGuest,
	userProgress,
} from "./helpers";

/** TUTOR_GATEWAY_URL in the "test" mode of cloudflare.config.ts. */
const GATEWAY = "https://gateway.test/v1/test-account/beeready/anthropic";
const ALL_QUESTIONS: KeyedQuestion[] = [...practicePacks, mock1Pack].flatMap((p) => p.questions);

// ---- a stand-in for Claude behind AI Gateway --------------------------------------------------------

interface ClaudeCall {
	url: string;
	headers: Headers;
	body: {
		model: string;
		max_tokens: number;
		fallbacks: unknown;
		output_config: { effort: string; format: { type: string; schema: unknown } };
		system: string;
		messages: { role: string; content: string }[];
		thinking?: unknown;
	};
}

type Reply = (call: ClaudeCall) => Response | Promise<Response>;

/** A Messages API reply whose text block is the structured output {text, agrees_with_key}. */
function claudeReply(text: string, opts: { agrees?: boolean; stopReason?: string; model?: string; raw?: string } = {}) {
	return Response.json({
		id: `msg_${crypto.randomUUID()}`,
		type: "message",
		role: "assistant",
		model: opts.model ?? TUTOR_MODEL,
		content: [
			{ type: "thinking", thinking: "", signature: "sig" },
			{ type: "text", text: opts.raw ?? JSON.stringify({ text, agrees_with_key: opts.agrees ?? true }) },
		],
		stop_reason: opts.stopReason ?? "end_turn",
		stop_sequence: null,
		usage: { input_tokens: 900, output_tokens: 400 },
	});
}

const textFor = (body: ClaudeCall["body"]) => {
	const kind = body.messages[0]!.content.includes("<task>ยกตัวอย่าง</task>") ? "example" : "explain";
	return `คำอธิบายทดสอบ (${kind}) สำหรับข้อนี้\n\n1. ขั้นแรก\n2. ขั้นที่สอง`;
};

let google: FakeGoogle;
let googleKeys: object[] = [];
let reply: Reply;
let calls: ClaudeCall[];

/**
 * Every outbound fetch goes through here (the Worker and its Durable Objects run in the tests'
 * isolate). Claude is answered by `reply`; Google's JWKS is served for the one test that signs in.
 * Anything else fails the test, so the suite stays offline.
 */
function mockOutbound() {
	calls = [];
	return vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = new Request(input, init);
		if (req.url === GOOGLE_CERTS_URL) return Response.json({ keys: googleKeys });
		if (!req.url.startsWith(`${GATEWAY}/`)) throw new Error(`unexpected outbound fetch in a test: ${req.url}`);
		const call: ClaudeCall = { url: req.url, headers: req.headers, body: (await req.json()) as ClaudeCall["body"] };
		calls.push(call);
		return reply(call);
	});
}

beforeAll(async () => {
	google = await createFakeGoogle();
});
beforeEach(async () => {
	reply = (call) => claudeReply(textFor(call.body));
	googleKeys = [google.publicJwk];
	mockOutbound();
	// The cache is shared by every test in this file (one D1 per file): start each test empty.
	await env.DB.prepare("DELETE FROM tutor_answers").run();
});
afterEach(() => {
	vi.restoreAllMocks();
});

// ---- requests -------------------------------------------------------------------------------------

/** A fresh client IP per test, so the per-IP guest limit of one test never reaches another. */
function newIp(): string {
	const b = crypto.getRandomValues(new Uint8Array(3));
	return `10.${b[0]}.${b[1]}.${b[2]}`;
}

function askTutor(client: Client, questionId: string, kind: TutorKind, ip: string) {
	return client.post<TutorResponse & { error?: string }>("/api/tutor", { questionId, kind }, { headers: { "cf-connecting-ip": ip } });
}

/** Practice feedback for one question, as the lesson's ตรวจคำตอบ button asks for it. */
async function check(client: Client, questionId: string) {
	const res = await client.get(`/api/check?q=${questionId}&c=0`);
	expect(res.status, JSON.stringify(res.body)).toBe(200);
}

async function guestWhoChecked(questionId: string): Promise<Client> {
	const guest = await signInGuest();
	await check(guest, questionId);
	return guest;
}

function cachedRows(questionId: string) {
	return env.DB.prepare("SELECT * FROM tutor_answers WHERE question_id = ? ORDER BY kind")
		.bind(questionId)
		.all<Record<string, unknown>>()
		.then((r) => r.results);
}

/** The Worker's fetch handler with a changed env (no exports needed: these paths reach no Durable Object). */
async function fetchWithEnv(path: string, overrides: Partial<Env>, init?: RequestInit) {
	const e = { ...(env as unknown as Env), ...overrides } as Env;
	return worker.fetch!(new Request(`http://localhost${path}`, init) as Request<unknown, IncomingRequestCfProperties>, e, createExecutionContext());
}

/** JSON log lines the Worker wrote with console.log, by event. */
function logged(spy: ReturnType<typeof vi.spyOn>, event: string): Record<string, unknown>[] {
	return spy.mock.calls
		.map((args: unknown[]) => {
			try {
				return JSON.parse(String(args[0])) as Record<string, unknown>;
			} catch {
				return null;
			}
		})
		.filter((x: Record<string, unknown> | null): x is Record<string, unknown> => x?.event === event);
}

// ---- tests ----------------------------------------------------------------------------------------

describe("AI tutor feature flag", () => {
	it("is on in /api/features when ANTHROPIC_API_KEY is set", async () => {
		const res = await fetchWithEnv("/api/features", {});
		expect(((await res.json()) as FeaturesResponse).tutor).toBe(true);
	});

	it.each([
		["missing", undefined],
		["empty", ""],
		["blank", "   "],
	])("is off when the key is %s: /api/features says so and /api/tutor answers 503", async (_label, key) => {
		const features = await fetchWithEnv("/api/features", { ANTHROPIC_API_KEY: key });
		expect(((await features.json()) as FeaturesResponse).tutor).toBe(false);
		const res = await fetchWithEnv(
			"/api/tutor",
			{ ANTHROPIC_API_KEY: key },
			{ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ questionId: "ana-001", kind: "explain" }) },
		);
		expect(res.status).toBe(503);
		expect(await res.json()).toEqual({ error: "tutor_disabled" });
		expect(calls).toHaveLength(0);
	});
});

describe("POST /api/tutor", () => {
	it("needs a session and a valid request", async () => {
		const ip = newIp();
		expect((await askTutor(new Client(), "ana-001", "explain", ip)).status).toBe(401);

		const guest = await guestWhoChecked("ana-001");
		const post = (body: unknown) => guest.post("/api/tutor", body, { headers: { "cf-connecting-ip": ip } });
		expect((await post({ questionId: "ana-001", kind: "hint" })).body).toEqual({ error: "invalid_request" });
		expect((await post({ questionId: "ana-001" })).status).toBe(400);
		expect((await post({ kind: "explain" })).status).toBe(400);
		expect((await guest.post("/api/tutor", undefined, { raw: "not json", headers: { "cf-connecting-ip": ip } })).status).toBe(400);
		const unknown = await post({ questionId: "nope-999", kind: "explain" });
		expect(unknown.status).toBe(404);
		expect(unknown.body).toEqual({ error: "unknown_question" });
		// A cross-site page cannot spend the user's requests.
		const cross = await guest.post("/api/tutor", { questionId: "ana-001", kind: "explain" }, { origin: "https://evil.example" });
		expect(cross.status).toBe(403);
		expect(calls).toHaveLength(0);
	});

	it("answers 403 before the answer was shown, and never calls Claude for it", async () => {
		const ip = newIp();
		const guest = await signInGuest();

		// Practice: nothing checked yet.
		const before = await askTutor(guest, "ana-001", "explain", ip);
		expect(before.status).toBe(403);
		expect(before.body).toEqual({ error: "answer_not_checked" });
		expect((await askTutor(guest, "ana-001", "example", ip)).status).toBe(403);

		// Checking one question unlocks that question only.
		await check(guest, "ana-001");
		const after = await askTutor(guest, "ana-001", "explain", ip);
		expect(after.status, JSON.stringify(after.body)).toBe(200);
		expect(after.body).toEqual({ questionId: "ana-001", kind: "explain", text: expect.stringContaining("คำอธิบายทดสอบ") });
		expect((await askTutor(guest, "ana-002", "explain", ip)).status).toBe(403);

		// Mock exam questions cannot be checked; they are revealed by submitting the exam (even blank).
		expect((await askTutor(guest, "m1-01", "explain", ip)).status).toBe(403);
		await guest.record(attempt("mock", "mock-1", mock1Pack.questions.map((q) => ({ questionId: q.id, choice: null, timeMs: 0 }))));
		expect((await askTutor(guest, "m1-01", "explain", ip)).status).toBe(200);
		expect((await askTutor(guest, "m1-30", "example", ip)).status).toBe(200);

		// Another user's check does not count for this one.
		const other = await signInGuest();
		expect((await askTutor(other, "ana-001", "explain", ip)).status).toBe(403);
		expect(calls).toHaveLength(3);
	});

	it("does not count a submitted lesson or drill: only its checks show answers", async () => {
		const ip = newIp();
		const guest = await signInGuest();
		// A drill submission returns no answers, so it unlocks nothing (no way around the check limit).
		await guest.record(attempt("drill", "drill", answersFor(["eng-001", "civ-001"])));
		expect((await askTutor(guest, "eng-001", "explain", ip)).status).toBe(403);
		await check(guest, "eng-001");
		expect((await askTutor(guest, "eng-001", "explain", ip)).status).toBe(200);
		expect((await askTutor(guest, "civ-001", "explain", ip)).status).toBe(403);
	});

	it("counts a retried mock submission again (its review is sent again)", async () => {
		const ip = newIp();
		const guest = await signInGuest();
		const mock = attempt("mock", "mock-1", answersFor(mock1Pack.questions.map((q) => q.id)));
		await guest.record(mock);
		// As if the set was recorded before schema v3 and its answers were compacted since.
		const { id } = await guest.me();
		await runInDurableObject(userProgress(id), (_i, state) => {
			state.storage.sql.exec(`DELETE FROM revealed`);
		});
		expect((await askTutor(guest, "m1-02", "explain", ip)).status).toBe(403);
		const retry = await guest.post<{ duplicate: boolean; review?: unknown[] }>("/api/attempts", mock);
		expect(retry.status).toBe(200);
		expect(retry.body.duplicate).toBe(true);
		expect(retry.body.review).toHaveLength(mock1Pack.questions.length);
		expect((await askTutor(guest, "m1-02", "explain", ip)).status).toBe(200);
	});

	it("generates once per question, pack version, kind and prompt version, and serves every learner from D1", async () => {
		const ip = newIp();
		const log = vi.spyOn(console, "log");
		const a = await guestWhoChecked("ana-002");
		const first = await askTutor(a, "ana-002", "explain", ip);
		expect(first.status).toBe(200);
		expect(calls).toHaveLength(1);

		// The same learner again, and another learner: a cache hit, no second call.
		const again = await askTutor(a, "ana-002", "explain", ip);
		const b = await guestWhoChecked("ana-002");
		const other = await askTutor(b, "ana-002", "explain", ip);
		expect(again.body).toEqual(first.body);
		expect(other.body).toEqual(first.body);
		expect(calls).toHaveLength(1);

		// The other kind is its own text.
		const example = await askTutor(b, "ana-002", "example", ip);
		expect(example.status).toBe(200);
		expect(example.body.text).toContain("(example)");
		expect(calls).toHaveLength(2);
		expect((await askTutor(a, "ana-002", "example", ip)).body).toEqual(example.body);
		expect(calls).toHaveLength(2);

		const rows = await cachedRows("ana-002");
		expect(rows).toEqual([
			expect.objectContaining({ kind: "example", pack_version: 2, prompt_version: PROMPT_VERSION, model: TUTOR_MODEL }),
			expect.objectContaining({
				kind: "explain",
				pack_version: 2,
				prompt_version: PROMPT_VERSION,
				model: TUTOR_MODEL,
				agrees_with_key: 1,
				input_tokens: 900,
				output_tokens: 400,
				text: first.body.text,
			}),
		]);

		// One log line per generation: IDs and counts, no user and no text.
		const generated = logged(log, "tutor_generated");
		expect(generated).toHaveLength(2);
		expect(Object.keys(generated[0]!).sort()).toEqual(
			["agreesWithKey", "event", "inputTokens", "kind", "ms", "model", "outputTokens", "packVersion", "promptVersion", "questionId", "saved"].sort(),
		);
		expect(JSON.stringify(generated)).not.toContain((await a.me()).id);
	});

	it("generates again after an admin deletes the cached row", async () => {
		const ip = newIp();
		const guest = await guestWhoChecked("ana-004");
		await askTutor(guest, "ana-004", "explain", ip);
		await env.DB.prepare("DELETE FROM tutor_answers WHERE question_id = ? AND kind = ?").bind("ana-004", "explain").run();
		reply = () => claudeReply("ข้อความใหม่หลังลบแคช ยาวพอสำหรับการตรวจ");
		const res = await askTutor(guest, "ana-004", "explain", ip);
		expect(res.body.text).toBe("ข้อความใหม่หลังลบแคช ยาวพอสำหรับการตรวจ");
		expect(calls).toHaveLength(2);
		// The gateway's own cache is skipped, so the gateway cannot bring the deleted text back.
		expect(calls.every((c) => c.headers.get("cf-aig-skip-cache") === "true")).toBe(true);
	});

	it("runs one generation for concurrent first requests", async () => {
		const ip = newIp();
		const learners = await Promise.all(Array.from({ length: 6 }, () => guestWhoChecked("ana-003")));
		const answer = vi.spyOn(TutorGenerator.prototype, "answer");
		let release!: () => void;
		const gate = new Promise<void>((resolve) => (release = resolve));
		reply = async (call) => {
			await gate;
			return claudeReply(textFor(call.body));
		};

		const pending = learners.map((g) => askTutor(g, "ana-003", "explain", ip));
		// Every request missed the D1 cache and is waiting on the generator object, which has asked
		// Claude once.
		await vi.waitFor(() => expect(answer).toHaveBeenCalledTimes(6), { timeout: 5_000 });
		expect(calls).toHaveLength(1);
		release();
		const results = await Promise.all(pending);

		expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200]);
		expect(new Set(results.map((r) => r.body.text)).size).toBe(1);
		expect(calls).toHaveLength(1);
		expect(await cachedRows("ana-003")).toHaveLength(1);
	});

	it("does not cache a failure and cools down refused/truncated/invalid_output for 5 minutes (not upstream)", async () => {
		const ip = newIp();
		const log = vi.spyOn(console, "log");
		const guest = await signInGuest();
		const upstreamQ = "ana-005";
		await check(guest, upstreamQ);
		reply = () => Response.json({ type: "error", error: { type: "invalid_request_error", message: "test" } }, { status: 400 });
		const upRes = await askTutor(guest, upstreamQ, "explain", ip);
		expect(upRes.status).toBe(502);
		expect(upRes.body).toEqual({ error: "tutor_unavailable" });
		expect(await cachedRows(upstreamQ)).toEqual([]);
		// Upstream errors do not trigger cooldown: the next request succeeds.
		reply = (call) => claudeReply(textFor(call.body));
		expect((await askTutor(guest, upstreamQ, "explain", ip)).status).toBe(200);
		expect(await cachedRows(upstreamQ)).toHaveLength(1);

		const cases: { q: string; kind: TutorKind; reason: string; reply: Reply }[] = [
			{ q: "eng-001", kind: "explain", reason: "refused", reply: () => claudeReply("", { stopReason: "refusal" }) },
			{ q: "eng-002", kind: "explain", reason: "truncated", reply: () => claudeReply("ข้อความที่ถูกตัดกลางคัน ยาวพอสำหรับการตรวจ", { stopReason: "max_tokens" }) },
			{ q: "eng-003", kind: "explain", reason: "invalid_output", reply: () => claudeReply("", { raw: "นี่ไม่ใช่ JSON" }) },
			{ q: "eng-004", kind: "explain", reason: "invalid_output", reply: () => claudeReply("สั้น") },
			{ q: "eng-005", kind: "explain", reason: "invalid_output", reply: () => claudeReply("", { raw: JSON.stringify({ text: "ไม่มีธง agrees_with_key ในคำตอบนี้" }) }) },
		];
		for (const item of cases) {
			await check(guest, item.q);
			reply = item.reply;
			const callsBefore = calls.length;
			const res = await askTutor(guest, item.q, item.kind, ip);
			expect(res.status, item.q).toBe(502);
			expect(res.body).toEqual({ error: "tutor_unavailable" });
			expect(await cachedRows(item.q)).toEqual([]);
			expect(calls.length).toBe(callsBefore + 1);
			// Repeated tap hits the 5-min cooldown without calling Claude again.
			const again = await askTutor(guest, item.q, item.kind, ip);
			expect(again.status, `${item.q} cooldown`).toBe(502);
			expect(calls.length).toBe(callsBefore + 1);
		}
		expect(logged(log, "tutor_failed").map((l) => l.reason)).toEqual([
			"upstream",
			"refused",
			"truncated",
			"invalid_output",
			"invalid_output",
			"invalid_output",
		]);
		expect(logged(log, "tutor_failed")[0]).toMatchObject({ status: 400 });
	});

	it("keeps a text that says it is unsure, flagged for an editor", async () => {
		const ip = newIp();
		const guest = await guestWhoChecked("civ-002");
		reply = () =>
			claudeReply("## อธิบาย\n\n\n\nข้อนี้ตอบตามเฉลย   \nส่วนนี้ผู้ช่วย AI ไม่แน่ใจ แนะนำให้ตรวจสอบกับเฉลยอีกครั้ง", { agrees: false });
		const res = await askTutor(guest, "civ-002", "explain", ip);
		expect(res.status).toBe(200);
		// Cleaned: no heading mark, no trailing spaces, at most one blank line.
		expect(res.body.text).toBe("อธิบาย\n\nข้อนี้ตอบตามเฉลย\nส่วนนี้ผู้ช่วย AI ไม่แน่ใจ แนะนำให้ตรวจสอบกับเฉลยอีกครั้ง");
		expect(await cachedRows("civ-002")).toEqual([expect.objectContaining({ agrees_with_key: 0 })]);
	});
});

describe("the request to Claude", () => {
	it("goes through AI Gateway to the chosen model with the fallback and the gateway headers", async () => {
		const ip = newIp();
		const guest = await guestWhoChecked("ana-006");
		await askTutor(guest, "ana-006", "explain", ip);
		const [call] = calls;
		const url = new URL(call!.url);
		expect(`${url.origin}${url.pathname}`).toBe(`${GATEWAY}/v1/messages`);
		// AI Gateway takes the provider key from x-api-key only: the SDK's bearer header is removed.
		expect(call!.headers.get("x-api-key")).toBe("test-anthropic-key");
		expect(call!.headers.get("authorization")).toBeNull();
		expect(call!.headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
		expect(call!.headers.get("cf-aig-skip-cache")).toBe("true");
		expect(JSON.parse(call!.headers.get("cf-aig-metadata")!)).toEqual({
			app: "beeready-tutor",
			questionId: "ana-006",
			kind: "explain",
			packVersion: 2,
			promptVersion: PROMPT_VERSION,
		});
		// No gateway token is set in the test env, so none is sent.
		expect(call!.headers.get("cf-aig-authorization")).toBeNull();
		expect(call!.body).toMatchObject({
			model: "claude-opus-5-5",
			fallbacks: "default",
			output_config: { effort: "high", format: { type: "json_schema" } },
		});
		// Thinking is left to the model's default (adaptive); a disabled thinking or a budget would be a 400.
		expect(call!.body.thinking).toBeUndefined();
		expect(call!.body.messages).toHaveLength(1);
	});

	it("sends the gateway token when Authenticated Gateway is on", async () => {
		const ctx = questionContext("ana-007")!;
		const { generateTutorAnswer } = await import("../src/tutor");
		await generateTutorAnswer({ ...(env as unknown as Env), AI_GATEWAY_TOKEN: "gateway-token" }, ctx, "explain");
		expect(calls[0]!.headers.get("cf-aig-authorization")).toBe("Bearer gateway-token");
	});

	it("holds the question, its choices, the answer key and the explanation, and the task", async () => {
		const ip = newIp();
		const q = question("ana-008");
		const guest = await guestWhoChecked(q.id);
		await askTutor(guest, q.id, "explain", ip);
		await askTutor(guest, q.id, "example", ip);
		const [explain, example] = calls.map((c) => c.body.messages[0]!.content);
		for (const content of [explain!, example!]) {
			expect(content).toContain(q.prompt);
			for (const choice of q.choices) expect(content).toContain(choice);
			expect(content).toContain(`<answer_key>${"กขคงจ"[q.answerIndex]}. ${q.choices[q.answerIndex]}</answer_key>`);
			expect(content).toContain(q.explanation);
		}
		expect(explain).toContain("<task>อธิบายเพิ่ม</task>");
		expect(example).toContain("<task>ยกตัวอย่าง</task>");
		// The system prompt is the same for every question: no question data in it.
		expect(calls[0]!.body.system).toBe(calls[1]!.body.system);
		expect(calls[0]!.body.system).toContain("answer_key");
	});

	it("never includes another question's data, for any question and kind", () => {
		for (const q of ALL_QUESTIONS) {
			const ctx = questionContext(q.id)!;
			expect(ctx.question).toEqual(q);
			for (const kind of ["explain", "example"] as const) {
				const prompt = buildTutorPrompt(ctx, kind);
				const all = `${prompt.system}\n${prompt.user}`;
				for (const other of ALL_QUESTIONS) {
					if (other.id === q.id) continue;
					expect(all, `${q.id} (${kind}) holds ${other.id}`).not.toContain(other.id);
					if (other.explanation !== q.explanation) expect(all, `${q.id} holds ${other.id}'s explanation`).not.toContain(other.explanation);
					if (other.prompt !== q.prompt && !q.prompt.includes(other.prompt)) {
						expect(all, `${q.id} holds ${other.id}'s prompt`).not.toContain(other.prompt);
					}
				}
				expect(all).not.toContain(q.id);
			}
		}
	});

	it("checks what a real request carries, for a question with a passage and one with a table", async () => {
		const ip = newIp();
		const withPassage = ALL_QUESTIONS.find((q) => q.passage)!;
		const withTable = ALL_QUESTIONS.find((q) => q.table)!;
		for (const q of [withPassage, withTable]) {
			const guest = await signInGuest();
			if (q.id.startsWith("m1-")) {
				await guest.record(attempt("mock", "mock-1", mock1Pack.questions.map((x) => ({ questionId: x.id, choice: null, timeMs: 0 }))));
			} else {
				await check(guest, q.id);
			}
			calls = [];
			expect((await askTutor(guest, q.id, "explain", ip)).status).toBe(200);
			const sent = JSON.stringify(calls[0]!.body);
			if (q.passage) expect(calls[0]!.body.messages[0]!.content).toContain(q.passage);
			if (q.table) for (const cell of q.table.rows.flat()) expect(calls[0]!.body.messages[0]!.content).toContain(cell);
			for (const other of ALL_QUESTIONS) {
				if (other.id === q.id || other.explanation === q.explanation) continue;
				expect(sent).not.toContain(JSON.stringify(other.explanation).slice(1, -1));
			}
		}
	});
});

describe("burst limits", () => {
	// The local rate limiter counts per clock minute, so a burst that crosses into the next minute starts again at 0.
	// Start each burst with enough of the minute left for it to finish.
	beforeEach(async () => {
		const left = 60_000 - (Date.now() % 60_000);
		if (left < 15_000) await new Promise((r) => setTimeout(r, left + 100));
	}, 30_000);

	it("allows 20 requests a minute per user, then 429", async () => {
		const ip = newIp();
		const guest = await guestWhoChecked("ana-009");
		for (let i = 0; i < 20; i++) expect((await askTutor(guest, "ana-009", "explain", ip)).status).toBe(200);
		const limited = await askTutor(guest, "ana-009", "explain", ip);
		expect(limited.status).toBe(429);
		expect(limited.body).toEqual({ error: "too_many_requests" });
		expect(limited.headers.get("retry-after")).toBe("60");
		// Another user on the same IP is not affected, and only one text was generated.
		const other = await guestWhoChecked("ana-009");
		expect((await askTutor(other, "ana-009", "explain", ip)).status).toBe(200);
		expect(calls).toHaveLength(1);
	});

	it("allows 120 requests a minute from one IP across guests, not counting signed-in users", async () => {
		const ip = newIp();
		const guests = await Promise.all(Array.from({ length: 7 }, () => guestWhoChecked("ana-010")));
		let ok = 0;
		for (const g of guests.slice(0, 6)) {
			for (let i = 0; i < 20; i++) if ((await askTutor(g, "ana-010", "explain", ip)).status === 200) ok++;
		}
		expect(ok).toBe(120);
		// A seventh guest on the same IP, under its own per-user limit, is stopped by the IP limit.
		const limited = await askTutor(guests[6]!, "ana-010", "explain", ip);
		expect(limited.status).toBe(429);
		expect(limited.headers.get("retry-after")).toBe("60");
		// The same guest from another IP is fine.
		expect((await askTutor(guests[6]!, "ana-010", "explain", newIp())).status).toBe(200);

		// A signed-in (Google) user on the busy IP is limited per user only.
		const learner = await guestWhoChecked("ana-010");
		const token = await signGoogleIdToken(google, { sub: "1000tutor", email: "learner-tutor@example.com", name: "Learner tutor" });
		const signIn = await learner.post("/api/auth/sign-in/social", { provider: "google", idToken: { token } });
		expect(signIn.status, JSON.stringify(signIn.body)).toBe(200);
		expect((await learner.me()).isAnonymous).toBe(false);
		expect((await askTutor(learner, "ana-010", "explain", ip)).status).toBe(200);
		expect(calls).toHaveLength(1);
	});
});

describe("questions a user has been shown (UserProgress schema v3)", () => {
	it("fills `revealed` from the attempts of an object migrated from version 2", async () => {
		const ip = newIp();
		const guest = await signInGuest();
		await check(guest, "ana-011");
		await guest.record(attempt("drill", "drill", answersFor(["ana-011", "eng-003"])));
		await guest.record(attempt("mock", "mock-1", answersFor(mock1Pack.questions.map((q) => q.id))));
		const { id } = await guest.me();

		// Turn the object back into a version-2 one: no revealed table, schema_version 2.
		await runInDurableObject(userProgress(id), (instance, state) => {
			state.storage.sql.exec(`DROP TABLE revealed`);
			state.storage.sql.exec(`UPDATE meta SET value = '2' WHERE key = 'schema_version'`);
			(instance as unknown as { schemaReady: boolean }).schemaReady = false;
		});
		// Mocks are backfilled; practice checks were not recorded before v3, and drills reveal nothing.
		expect((await askTutor(guest, "m1-05", "explain", ip)).status).toBe(200);
		expect((await askTutor(guest, "ana-011", "explain", ip)).status).toBe(403);
		expect((await askTutor(guest, "eng-003", "explain", ip)).status).toBe(403);
		const version = await runInDurableObject(userProgress(id), (_i, state) =>
			state.storage.sql.exec<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema_version'`).one().value,
		);
		expect(version).toBe("4");
		expect((await userProgress(id).exportData()).revealed).toHaveLength(mock1Pack.questions.length);
	});

	it("imports `revealed` from a dump with its times, and from the attempts of a dump made before version 3", async () => {
		const stub = userProgress(`import-${crypto.randomUUID()}`);
		const revealedAt = async () =>
			Object.fromEntries(((await stub.exportData()).revealed ?? []).map((r) => [r.question_id, r.revealed_at]));
		await stub.importData({ version: 1, profile: null, attempts: [], reports: [], revealed: [{ question_id: "ana-013", revealed_at: 5_000 }] });
		expect(await stub.hasRevealed("ana-013")).toBe(true);
		expect(await stub.hasRevealed("ana-014")).toBe(false);
		// The time the answer was shown, not the time of the import.
		expect(await revealedAt()).toEqual({ "ana-013": 5_000 });
		// Another import (a second guest of the same person) keeps the earlier time of a question
		// both have seen.
		await stub.importData({
			version: 1,
			profile: null,
			attempts: [],
			reports: [],
			revealed: [
				{ question_id: "ana-013", revealed_at: 3_000 },
				{ question_id: "ana-012", revealed_at: 9_000 },
			],
		});
		await stub.importData({ version: 1, profile: null, attempts: [], reports: [], revealed: [{ question_id: "ana-013", revealed_at: 7_000 }] });
		expect(await revealedAt()).toEqual({ "ana-013": 3_000, "ana-012": 9_000 });

		const source = await signInGuest();
		await source.record(attempt("drill", "drill", answersFor(["ana-014"])));
		await source.record(attempt("mock", "mock-1", answersFor(mock1Pack.questions.map((q) => q.id))));
		const old = await userProgress((await source.me()).id).exportData();
		const mock = old.attempts.find((a) => a.kind === "mock")!;
		delete old.revealed;
		await stub.importData(old);
		expect(await stub.hasRevealed("m1-07")).toBe(true);
		expect(await stub.hasRevealed("ana-014")).toBe(false);
		// Rebuilt from the mock itself: its finish time.
		expect((await revealedAt())["m1-07"]).toBe(mock.finished_at);
	});

	it("is erased with the rest of the progress", async () => {
		const ip = newIp();
		const guest = await guestWhoChecked("ana-015");
		expect((await askTutor(guest, "ana-015", "explain", ip)).status).toBe(200);
		expect((await guest.post("/api/progress/reset", {})).status).toBe(200);
		expect((await askTutor(guest, "ana-015", "explain", ip)).status).toBe(403);
	});
});

describe("reporting a tutor text", () => {
	it("takes the 'ai-tutor' reason with the kind, and needs the kind", async () => {
		const guest = await guestWhoChecked("ana-016");
		const res = await guest.post("/api/reports", { questionId: "ana-016", reason: "ai-tutor", tutorKind: "example", note: "ตัวอย่างคำนวณผิด" });
		expect(res.status).toBe(201);
		expect((await guest.post("/api/reports", { questionId: "ana-017", reason: "ai-tutor" })).status).toBe(400);
		expect((await guest.post("/api/reports", { questionId: "ana-017", reason: "ai-tutor", tutorKind: "hint" })).status).toBe(400);
		const reports = (await userProgress((await guest.me()).id).exportData()).reports;
		expect(reports).toEqual([expect.objectContaining({ question_id: "ana-016", reason: "ai-tutor", note: "tutor:example ตัวอย่างคำนวณผิด" })]);
	});
});

describe("cleanTutorText", () => {
	it("drops heading marks, trailing spaces and extra blank lines", () => {
		expect(cleanTutorText("  \n# หัวข้อ\r\nบรรทัด  \n\n\n\n1. ขั้นแรก\t\n")).toBe("หัวข้อ\nบรรทัด\n\n1. ขั้นแรก");
	});
});
