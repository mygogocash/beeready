import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { deviceLabel } from "../src/admin-learners";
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
});
