import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";

import { grantPassRecord } from "../src/billing";
import worker from "../src/index";
import type { UserProgress } from "../src/progress-do";
import { deleteAccount } from "../src/user-deletion";
import { Client, ORIGIN } from "./helpers";

const ns = exports.UserProgress as unknown as DurableObjectNamespace<UserProgress>;
const store = new Map<string, { body: Uint8Array; type?: string }>();
const bucket = {
	async put(key: string, value: ArrayBuffer, opts?: { httpMetadata?: { contentType?: string } }) {
		store.set(key, { body: new Uint8Array(value).slice(), type: opts?.httpMetadata?.contentType });
	},
	async get(key: string) {
		const item = store.get(key);
		return item ? { body: new Response(item.body as BodyInit).body, httpMetadata: { contentType: item.type } } : null;
	},
	async delete(key: string | string[]) {
		for (const k of Array.isArray(key) ? key : [key]) store.delete(k);
	},
} as unknown as R2Bucket;

const PNG_FIRST = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const PNG_SECOND = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 5, 6, 7, 8]);

type WorkerEnv = Parameters<typeof worker.fetch>[1];
type IncomingRequest = Parameters<typeof worker.fetch>[0];

async function call(method: string, path: string, headers: Record<string, string>, body?: BodyInit, token: string | undefined = "secret") {
	const ctx = createExecutionContext();
	Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
	const res = await worker.fetch(
		new Request(`${ORIGIN}/api${path}`, { method, headers: { origin: ORIGIN, ...headers }, body }) as IncomingRequest,
		{ ...(env as unknown as WorkerEnv), SETTINGS_WRITE_TOKEN: token, SLIP_R2: bucket },
		ctx,
	);
	const bytes = new Uint8Array(await res.arrayBuffer());
	await waitOnExecutionContext(ctx);
	const text = new TextDecoder().decode(bytes);
	return { status: res.status, type: res.headers.get("content-type") ?? "", bytes, text, json: () => JSON.parse(text) };
}
const admin = (path: string) => call("GET", path, { authorization: "Bearer secret" });

async function learner() {
	const client = new Client();
	const res = await client.post("/api/auth/sign-up/email", { email: `ps-${crypto.randomUUID().slice(0, 8)}@example.com`, password: "honey-pass-123", name: "PS" });
	expect(res.status).toBe(200);
	const id = (await client.me()).id as string;
	const send = (passId: string, body: BodyInit = PNG_FIRST, type = "image/png") => call("POST", `/billing/passes/${passId}/slip`, { cookie: [...client.cookies].map(([k, v]) => `${k}=${v}`).join("; "), "content-type": type }, body);
	return { id, send };
}
const pi = () => `pi_${crypto.randomUUID().replaceAll("-", "")}`;

describe("slips kept as a record", () => {
	it("keeps the owner's slip, shows it to the admin, replaces it, and deletes it with the account", async () => {
		const a = await learner();
		const b = await learner();
		const id = pi();
		expect((await a.send(id)).status).toBe(404); // the webhook has not written the pass yet
		await grantPassRecord(env as never, { id, userId: a.id, plan: "year", amount: 245, paymentIntentId: id });
		expect((await b.send(id)).status).toBe(404);
		expect((await a.send(id, "x", "text/html")).status).toBe(415);
		expect((await a.send(id, "not-an-image", "image/png")).status).toBe(415);
		expect((await a.send(id, "x".repeat(2 * 1024 * 1024 + 1))).status).toBe(413);
		expect(store.size).toBe(0);

		expect((await a.send(id, PNG_FIRST)).status).toBe(200);
		expect((await a.send(id, PNG_SECOND)).status).toBe(200);
		expect(store.size).toBe(1);

		const list = (await admin("/admin/pass-slips?days=30")).json();
		expect(list.count).toBe(1);
		expect(list.rows[0]).toMatchObject({ id, userId: a.id, plan: "year", amount: 245, refunded: false, receiptNo: expect.stringMatching(/^BR-\d{4}-\d{6}$/) });
		const file = await admin(`/admin/pass-slips/${id}/file`);
		expect([file.status, file.type]).toEqual([200, "image/png"]);
		expect([...file.bytes]).toEqual([...PNG_SECOND]);
		expect((await admin(`/admin/learners/${a.id}`)).json().passes[0]).toMatchObject({ id, hasSlip: true });

		expect((await call("GET", "/admin/pass-slips", {})).status).toBe(401);
		expect((await call("GET", `/admin/pass-slips/${id}/file`, {})).status).toBe(401);

		await deleteAccount(env.DB, ns, a.id, crypto.randomUUID(), Date.now(), bucket);
		expect(store.size).toBe(0);
		expect((await admin("/admin/pass-slips?days=all")).json().count).toBe(0);
	});

	it("enforces ADMIN_SLIPS_TOKEN isolation and audits list and file view", async () => {
		const a = await learner();
		const id = pi();
		await grantPassRecord(env as never, { id, userId: a.id, plan: "year", amount: 245, paymentIntentId: id });
		expect((await a.send(id, PNG_FIRST)).status).toBe(200);

		const callScoped = async (path: string, token: string, operator?: string) => {
			const ctx = createExecutionContext();
			Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
			const headers = new Headers({ origin: ORIGIN, authorization: `Bearer ${token}` });
			if (operator) headers.set("x-admin-operator", operator);
			const res = await worker.fetch(
				new Request(`${ORIGIN}/api${path}`, { headers }) as IncomingRequest,
				{ ...(env as unknown as WorkerEnv), SETTINGS_WRITE_TOKEN: "legacy-tok", ADMIN_SLIPS_TOKEN: "slips-tok", SLIP_R2: bucket } as WorkerEnv,
				ctx,
			);
			await res.arrayBuffer();
			await waitOnExecutionContext(ctx);
			return res.status;
		};

		expect(await callScoped("/admin/pass-slips?days=30", "legacy-tok")).toBe(401);
		const logs: string[] = [];
		const spy = vi.spyOn(console, "info").mockImplementation((...args) => {
			logs.push(args.map(String).join(" "));
		});
		try {
			expect(await callScoped("/admin/pass-slips?days=30", "slips-tok", "finance@beeready.ing")).toBe(200);
			expect(await callScoped(`/admin/pass-slips/${id}/file`, "slips-tok", "finance@beeready.ing")).toBe(200);
		} finally {
			spy.mockRestore();
		}
		const audits = logs.map((l) => JSON.parse(l) as Record<string, unknown>).filter((e) => e.event === "admin_audit");
		expect(audits.map((x) => x.action)).toEqual(["pass_slips.list", "pass_slips.file_view"]);
		expect(audits[1]).toMatchObject({ passId: id, operator: "finance@beeready.ing" });
		await deleteAccount(env.DB, ns, a.id, crypto.randomUUID(), Date.now(), bucket);
	});
});
