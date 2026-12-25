import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import worker from "../src/index";
import { Client, ORIGIN } from "./helpers";

const r2 = makeMemoryR2();
function makeMemoryR2() {
	const store = new Map<string, { body: Uint8Array; contentType?: string }>();
	const bucket = {
		async put(key: string, value: ArrayBuffer | Uint8Array | string, opts?: { httpMetadata?: { contentType?: string } }) {
			const bytes =
				typeof value === "string"
					? new TextEncoder().encode(value)
					: value instanceof Uint8Array
						? value
						: new Uint8Array(value);
			store.set(key, { body: bytes.slice(), contentType: opts?.httpMetadata?.contentType });
			return {} as R2Object;
		},
		async get(key: string) {
			const item = store.get(key);
			if (!item) return null;
			return {
				body: new ReadableStream({
					start(controller) {
						controller.enqueue(item.body);
						controller.close();
					},
				}),
				httpMetadata: item.contentType ? { contentType: item.contentType } : {},
				async arrayBuffer() {
					return item.body.slice().buffer;
				},
			} as unknown as R2ObjectBody;
		},
		async delete(key: string | string[]) {
			for (const k of Array.isArray(key) ? key : [key]) store.delete(k);
		},
	} as unknown as R2Bucket;
	return { bucket, store };
}

type WorkerEnv = Parameters<typeof worker.fetch>[1];
type IncomingRequest = Parameters<typeof worker.fetch>[0];

async function admin(method: string, path: string, body?: BodyInit, token: string | null = "secret") {
	const ctx = createExecutionContext();
	Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
	const headers = new Headers(token ? { authorization: `Bearer ${token}` } : {});
	const res = await worker.fetch(
		new Request(`${ORIGIN}/api${path}`, { method, headers, body }) as IncomingRequest,
		{ ...(env as unknown as WorkerEnv), SETTINGS_WRITE_TOKEN: token ?? undefined, SLIP_R2: r2.bucket as unknown as R2Bucket },
		ctx,
	);
	await waitOnExecutionContext(ctx);
	const text = await res.text();
	return { status: res.status, body: (text && res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text) as any };
}

async function learnerId() {
	const client = new Client();
	const res = await client.post("/api/auth/sign-up/email", { email: `sl-${crypto.randomUUID().slice(0, 8)}@example.com`, password: "honey-pass-123", name: "SL" });
	expect(res.status).toBe(200);
	return (await client.me()).id as string;
}

const oid = () => `pp_${crypto.randomUUID().replaceAll("-", "")}`;
async function order(userId: string, status: string, reason: string | null, slip: number, extra: Record<string, unknown> = {}) {
	const id = oid();
	const now = Date.now();
	await env.DB.prepare(
		`INSERT INTO pp_order (id, user_id, plan, amount_thb, created_at, qr_expires_at, status, reason, slip_amount, decided_by, paid_at) VALUES (?, ?, 'month', 45, ?, ?, ?, ?, ?, ?, ?)`,
	)
		.bind(id, userId, now, now + 900_000, status, reason, slip, (extra.decidedBy as string) ?? null, status === "paid" ? now : null)
		.run();
	return id;
}

function form(action: string, withFile = true) {
	const f = new FormData();
	f.set("action", action);
	f.set("author", "L");
	if (withFile) f.set("file", new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], "s.jpg", { type: "image/jpeg" }));
	return f;
}

describe("admin slips", () => {
	it("needs the admin token", async () => {
		expect((await admin("GET", "/admin/slips", undefined, null)).status).toBe(404);
	});

	it("sorts orders into tabs and settles amounts that do not match", async () => {
		await env.DB.prepare("DELETE FROM pp_order").run();
		const user = await learnerId();
		const review = await order(user, "review", "unreadable", 45);
		const under = await order(user, "rejected", "amount", 40);
		const over = await order(user, "rejected", "amount", 50);
		await order(user, "paid", null, 45);
		await order(user, "paid", null, 45, { decidedBy: "L" });
		await order(user, "rejected", "not_slip", 0);

		const q = await admin("GET", "/admin/slips?tab=review");
		expect(q.status).toBe(200);
		expect(q.body.counts).toEqual({ review: 1, mismatch: 2, auto: 1, team: 1, closed: 1 });
		expect(q.body.rows.map((r: any) => r.id)).toEqual([review]);
		expect(q.body.month.total).toBe(90);

		// Underpaid: the learner sends the rest, so the plan is granted with their extra slip kept.
		expect((await admin("POST", `/admin/slips/${under}/resolve`, form("grant", false))).status).toBe(409);
		expect((await admin("POST", `/admin/slips/${under}/resolve`, form("topup", false))).status).toBe(400);
		expect((await admin("POST", `/admin/slips/${under}/resolve`, form("topup"))).status).toBe(200);
		const u = await admin("GET", `/admin/slips/${under}`);
		expect(u.body).toMatchObject({ status: "paid", decidedBy: "L", extraThb: 5, hasExtra: true });
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM pass WHERE id = ?").bind(under).first("n")).toBe(1);

		// Overpaid: grant now, then record the refund of the excess.
		expect((await admin("POST", `/admin/slips/${over}/resolve`, form("grant", false))).status).toBe(200);
		expect((await admin("GET", "/admin/slips?tab=mismatch")).body.rows.map((r: any) => r.id)).toEqual([over]);
		expect((await admin("POST", `/admin/slips/${over}/resolve`, form("refund_excess"))).status).toBe(200);
		const o = await admin("GET", `/admin/slips/${over}`);
		expect(o.body).toMatchObject({ status: "paid", refundThb: 5, hasRefund: true });
		expect((await admin("POST", `/admin/slips/${over}/resolve`, form("refund_excess"))).status).toBe(409);
		const file = await admin("GET", `/admin/slips/${over}/file/refund`);
		expect(file.status).toBe(200);

		// Underpaid refund closes the order.
		const under2 = await order(user, "rejected", "amount", 30);
		expect((await admin("POST", `/admin/slips/${under2}/resolve`, form("refund"))).status).toBe(200);
		const r = await admin("GET", `/admin/slips/${under2}`);
		expect(r.body).toMatchObject({ status: "rejected", reason: "refunded", refundThb: 30 });
		expect((await admin("GET", "/admin/slips?tab=mismatch")).body.counts.mismatch).toBe(0);

		// Reject spoofed non-image bytes even when Content-Type says image/jpeg.
		const badForm = new FormData();
		badForm.set("action", "topup");
		badForm.set("author", "L");
		badForm.set("file", new File([new TextEncoder().encode("not-a-jpeg")], "fake.jpg", { type: "image/jpeg" }));
		const underBad = await order(user, "rejected", "amount", 35);
		expect((await admin("POST", `/admin/slips/${underBad}/resolve`, badForm)).status).toBe(415);

		// Replay protection via slip_ref_hash on grant and refund.
		const hashConsumed = "a".repeat(64);
		await env.DB.prepare("INSERT INTO used_slip (trans_ref_hash, created_at) VALUES (?, ?)").bind(hashConsumed, Date.now()).run();
		const replayOrder = await order(user, "rejected", "amount", 50);
		await env.DB.prepare("UPDATE pp_order SET slip_ref_hash = ? WHERE id = ?").bind(hashConsumed, replayOrder).run();
		const dupRes = await admin("POST", `/admin/slips/${replayOrder}/resolve`, form("grant", false));
		expect(dupRes.status).toBe(409);
		expect(dupRes.body).toEqual({ error: "duplicate" });
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM pass WHERE id = ?").bind(replayOrder).first("n")).toBe(0);

		const hashFresh = "b".repeat(64);
		const freshRefund = await order(user, "rejected", "amount", 20);
		await env.DB.prepare("UPDATE pp_order SET slip_ref_hash = ? WHERE id = ?").bind(hashFresh, freshRefund).run();
		expect((await admin("POST", `/admin/slips/${freshRefund}/resolve`, form("refund"))).status).toBe(200);
		expect(await env.DB.prepare("SELECT trans_ref_hash FROM used_slip WHERE trans_ref_hash = ?").bind(hashFresh).first()).not.toBeNull();
	});

	it("counts people per exam set and reports per question for the set table", async () => {
		const user = await learnerId();
		await env.DB.prepare("INSERT INTO set_run (set_id, user_id, finished_at) VALUES ('a-full-1', ?, ?)").bind(user, Date.now()).run();
		await env.DB.prepare("INSERT INTO question_report (id, question_id, reason, created_at) VALUES (?, 'kru-en-01', 'unclear', ?)").bind(crypto.randomUUID(), Date.now() - 40 * 86_400_000).run();
		const all = await admin("GET", "/admin/sets/stats?days=all");
		expect(all.body.runs["a-full-1"]).toBeGreaterThanOrEqual(1);
		expect(all.body.reports["kru-en-01"]).toBeGreaterThanOrEqual(1);
		expect((await admin("GET", "/admin/sets/stats?days=30")).body.reports["kru-en-01"] ?? 0).toBe(0);
	});

	it("counts readers per lesson for the lesson table", async () => {
		const user = await learnerId();
		await env.DB.prepare("INSERT INTO lesson_read (lesson_id, user_id, read_at) VALUES ('a-an-math', ?, ?)").bind(user, Date.now() - 40 * 86_400_000).run();
		expect((await admin("GET", "/admin/lessons/stats?days=all")).body.reads["a-an-math"]).toBeGreaterThanOrEqual(1);
		expect((await admin("GET", "/admin/lessons/stats?days=30")).body.reads["a-an-math"] ?? 0).toBe(0);
	});
	it("lists the live bank and opens one set with its answers", async () => {
		const bank = await admin("GET", "/admin/bank");
		expect(bank.status).toBe(200);
		expect(bank.body.sets.some((s: { id: string }) => s.id === "a-full-1")).toBe(true);
		expect(bank.body.totalQuestions).toBeGreaterThan(0);
		expect(bank.body.bySubject["a-english"]).toBeGreaterThan(0);
		await env.DB.prepare("INSERT INTO question_report (id, question_id, reason, created_at) VALUES (?, 'kru-en-01', 'unclear', ?)").bind(crypto.randomUUID(), Date.now()).run();
		const withReports = await admin("GET", "/admin/bank?days=7&q=kru-en-01");
		expect(withReports.body.reported["a-full-1"]).toBeGreaterThanOrEqual(1);
		expect(withReports.body.matches).toContain("a-full-1");
		const set = await admin("GET", "/admin/bank/sets/a-full-1");
		expect(set.body.info.id).toBe("a-full-1");
		expect(set.body.questions.length).toBe(set.body.info.questionCount);
		expect(typeof set.body.questions[0].answerIndex).toBe("number");
		expect((await admin("GET", "/admin/bank/sets/nope")).status).toBe(404);
		expect((await admin("GET", "/admin/bank", undefined, null)).status).toBe(404);
	});
});
