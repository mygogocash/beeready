import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";

import { deviceLabel, listLearners } from "../src/admin-learners";
import type { UserProgress } from "../src/progress-do";
import worker from "../src/index";
import { Client, ORIGIN } from "./helpers";

type WorkerEnv = Parameters<typeof worker.fetch>[1];
type IncomingRequest = Parameters<typeof worker.fetch>[0];

async function admin(method: string, path: string, body?: unknown, token: string | null = "secret") {
	const ctx = createExecutionContext();
	Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
	const headers = new Headers(token ? { authorization: `Bearer ${token}` } : {});
	if (body !== undefined) headers.set("content-type", "application/json");
	const res = await worker.fetch(
		new Request(`${ORIGIN}/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }) as IncomingRequest,
		{ ...(env as unknown as WorkerEnv), SETTINGS_WRITE_TOKEN: token ?? undefined },
		ctx,
	);
	await waitOnExecutionContext(ctx);
	const text = await res.text();
	return { status: res.status, body: (text ? JSON.parse(text) : null) as any };
}

async function learner() {
	const client = new Client();
	const email = `lr-${crypto.randomUUID().slice(0, 8)}@example.com`;
	const res = await client.post("/api/auth/sign-up/email", { email, password: "honey-pass-123", name: "LR" }, { headers: { "user-agent": "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) Safari/604.1" } });
	expect(res.status).toBe(200);
	return { client, email, id: (await client.me()).id };
}

describe("admin learners", () => {
	it("needs the admin token", async () => {
		expect((await admin("GET", "/admin/learners", undefined, null)).status).toBe(404);
	});

	it("labels devices", () => {
		expect(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Line/14.1.0")).toBe("iPhone · LINE");
		expect(deviceLabel("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/120.0 Safari/537.36")).toBe("Mac · Chrome");
		expect(deviceLabel(null)).toBe("ไม่ทราบเครื่อง");
	});

	it("lists, opens and acts on one learner", async () => {
		const { client, email, id } = await learner();
		const list = await admin("GET", `/admin/learners?q=${encodeURIComponent(email)}`);
		expect(list.status).toBe(200);
		expect(list.body.rows).toHaveLength(1);
		expect(list.body.rows[0]).toMatchObject({ id, email, state: "trial", providers: ["email"], devices: 1 });

		const open = await admin("GET", `/admin/learners/${id}`);
		expect(open.status).toBe(200);
		expect(open.body.password.set).toBe(true);
		expect(open.body.devices[0]).toMatchObject({ device: "iPad · Safari", active: true });

		// Added days stack on the end of the current access and stay off the receipts.
		const before = open.body.access.until as number;
		const grant = await admin("POST", `/admin/learners/${id}/grant`, { days: 7, reason: "ระบบล่ม", message: "ขอโทษนะคะ", author: "L" });
		expect(grant.status).toBe(200);
		expect(grant.body.until).toBe(before + 7 * 86_400_000);
		expect((await admin("POST", `/admin/learners/${id}/grant`, { days: 0, reason: "x", author: "L" })).status).toBe(400);
		const history = await client.get("/api/billing/history");
		if (history.status === 200) expect(JSON.stringify(history.body)).not.toContain("grant_");

		expect((await admin("POST", `/admin/learners/${id}/notes`, { body: "ทักมาทาง LINE", author: "L" })).status).toBe(200);
		const again = await admin("GET", `/admin/learners/${id}`);
		expect(again.body.grants[0]).toMatchObject({ days: 7, reason: "ระบบล่ม", message: "ขอโทษนะคะ", author: "L" });
		expect(again.body.notes[0]).toMatchObject({ body: "ทักมาทาง LINE", author: "L" });
		expect(again.body.access.until).toBe(grant.body.until);

		// Sign out everywhere: the device stays in the history, ended by the team.
		const out = await admin("POST", `/admin/learners/${id}/sign-out`);
		expect(out.body.signedOut).toBe(1);
		expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM session WHERE user_id = ?").bind(id).first<{ n: number }>())?.n).toBe(0);
		void client;
		const after = await admin("GET", `/admin/learners/${id}`);
		expect(after.body.devices[0]).toMatchObject({ active: false, endedBy: "team" });

		expect((await admin("DELETE", `/admin/learners/${id}`)).body.ok).toBe(true);
		expect((await admin("GET", `/admin/learners/${id}`)).status).toBe(404);
		const left = await env.DB.prepare("SELECT (SELECT COUNT(*) FROM device_log WHERE user_id = ?1) + (SELECT COUNT(*) FROM admin_note WHERE user_id = ?1) + (SELECT COUNT(*) FROM day_grant WHERE user_id = ?1) AS n").bind(id).first<{ n: number }>();
		expect(left?.n).toBe(0);
	});

	it("says how each pass was paid, and leaves it empty when it was not recorded", async () => {
		const { id } = await learner();
		const now = Date.now();
		const add = (passId: string, method: string | null) =>
			env.DB.prepare("INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at, method) VALUES (?, ?, 'month', 45, ?, ?, ?, ?)").bind(passId, id, now, now, now + 86_400_000, method).run();
		const ids = { qr: `pi_${id}_qr`, card: `pi_${id}_card`, old: `cs_${id}`, slip: `pp_${id}` };
		await add(ids.qr, "promptpay");
		await add(ids.card, "card");
		await add(ids.old, null);
		await add(ids.slip, null);
		const open = await admin("GET", `/admin/learners/${id}`);
		const methods = Object.fromEntries((open.body.passes as { id: string; method: string | null }[]).map((p) => [p.id, p.method]));
		expect(methods).toEqual({ [ids.qr]: "promptpay", [ids.card]: "card", [ids.old]: null, [ids.slip]: "promptpay" });
	});

	it("stacks concurrent day grants atomically and rejects missing users", async () => {
		const missing = await admin("POST", "/admin/learners/no-such-user/grant", { days: 5, reason: "test", author: "L" });
		expect(missing.status).toBe(404);
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM pass WHERE user_id = 'no-such-user'").first("n")).toBe(0);

		const { id } = await learner();
		const before = (await admin("GET", `/admin/learners/${id}`)).body.access.until as number;
		const [g1, g2] = await Promise.all([
			admin("POST", `/admin/learners/${id}/grant`, { days: 5, reason: "r1", author: "L" }),
			admin("POST", `/admin/learners/${id}/grant`, { days: 7, reason: "r2", author: "L" }),
		]);
		expect(g1.status).toBe(200);
		expect(g2.status).toBe(200);
		const after = (await admin("GET", `/admin/learners/${id}`)).body.access.until as number;
		expect(after).toBe(before + 12 * 86_400_000);
	});

	it("skips kru:<id> DO lookups in listLearners for non-Kru learners", async () => {
		const { id, email } = await learner();
		let calls = 0;
		const spyNs = {
			getByName: () => {
				calls += 1;
				throw new Error("should not be called for non-Kru learner");
			},
		} as unknown as DurableObjectNamespace<UserProgress>;
		const res = await listLearners(env as never, { search: email }, spyNs);
		expect(res.rows.map((r) => r.id)).toEqual([id]);
		expect(res.rows[0]!.avatar).toBeNull();
		expect(calls).toBe(0);
	});

	it("isolates ADMIN_READ_TOKEN vs ADMIN_LEARNER_MUTATE_TOKEN and emits PII-safe audit logs", async () => {
		const { id, email } = await learner();
		const callScoped = async (method: string, path: string, token: string, body?: unknown, operator?: string) => {
			const ctx = createExecutionContext();
			Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
			const headers = new Headers({ authorization: `Bearer ${token}` });
			if (body !== undefined) headers.set("content-type", "application/json");
			if (operator) headers.set("x-admin-operator", operator);
			const res = await worker.fetch(
				new Request(`${ORIGIN}/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }) as IncomingRequest,
				{
					...(env as unknown as WorkerEnv),
					SETTINGS_WRITE_TOKEN: "legacy-tok",
					ADMIN_READ_TOKEN: "read-tok",
					ADMIN_LEARNER_MUTATE_TOKEN: "mutate-tok",
				} as WorkerEnv,
				ctx,
			);
			await waitOnExecutionContext(ctx);
			return res;
		};

		// Isolation: neither legacy nor wrong-scope token is accepted when scoped secrets are set.
		expect((await callScoped("GET", "/admin/learners", "legacy-tok")).status).toBe(401);
		expect((await callScoped("GET", "/admin/learners", "mutate-tok")).status).toBe(401);
		expect((await callScoped("GET", `/admin/learners/${id}`, "mutate-tok")).status).toBe(401);
		expect((await callScoped("POST", `/admin/learners/${id}/grant`, "read-tok", { days: 1, reason: "r", author: "L" })).status).toBe(401);
		expect((await callScoped("POST", `/admin/learners/${id}/notes`, "read-tok", { body: "secret-note", author: "L" })).status).toBe(401);
		expect((await callScoped("POST", `/admin/learners/${id}/sign-out`, "read-tok")).status).toBe(401);
		expect((await callScoped("DELETE", `/admin/learners/${id}`, "read-tok")).status).toBe(401);
		expect((await callScoped("DELETE", `/admin/learners/${id}`, "legacy-tok")).status).toBe(401);

		const logs: string[] = [];
		const spy = vi.spyOn(console, "info").mockImplementation((...args) => {
			logs.push(args.map(String).join(" "));
		});
		try {
			expect((await callScoped("GET", `/admin/learners?q=${encodeURIComponent(email)}`, "read-tok", undefined, "ops@beeready.ing")).status).toBe(200);
			expect((await callScoped("GET", `/admin/learners/${id}`, "read-tok", undefined, "ops@beeready.ing")).status).toBe(200);
			expect((await callScoped("POST", `/admin/learners/${id}/grant`, "mutate-tok", { days: 2, reason: "private-reason", author: "L" }, "ops@beeready.ing")).status).toBe(200);
			expect((await callScoped("POST", `/admin/learners/${id}/notes`, "mutate-tok", { body: "private-note-body", author: "L" }, "ops@beeready.ing")).status).toBe(200);
			expect((await callScoped("POST", `/admin/learners/${id}/sign-out`, "mutate-tok", undefined, "ops@beeready.ing")).status).toBe(200);
			expect((await callScoped("DELETE", `/admin/learners/${id}`, "mutate-tok", undefined, "ops@beeready.ing")).status).toBe(200);
		} finally {
			spy.mockRestore();
		}

		const audits = logs.map((l) => JSON.parse(l) as Record<string, unknown>).filter((e) => e.event === "admin_audit");
		expect(audits.map((a) => a.action)).toEqual([
			"learners.list",
			"learners.read",
			"learners.grant",
			"learners.note_add",
			"learners.sign_out",
			"learners.delete",
		]);
		const serialized = JSON.stringify(audits);
		expect(serialized).not.toContain(email);
		expect(serialized).not.toContain("private-reason");
		expect(serialized).not.toContain("private-note-body");
		expect(serialized).not.toContain("read-tok");
		expect(serialized).not.toContain("mutate-tok");
		for (const a of audits) expect(a.operator).toBe("ops@beeready.ing");
	});
});
