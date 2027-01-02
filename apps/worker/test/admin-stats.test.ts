import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bangkokStarts, logAdminAudit } from "../src/admin-stats";
import worker from "../src/index";
import { Client, ORIGIN } from "./helpers";

type WorkerEnv = Parameters<typeof worker.fetch>[1];
type IncomingRequest = Parameters<typeof worker.fetch>[0];

async function getOverview(token: string | undefined, auth?: string) {
	const ctx = createExecutionContext();
	Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
	const headers = new Headers(auth ? { authorization: auth } : {});
	const res = await worker.fetch(
		new Request(`${ORIGIN}/api/admin/overview`, { headers }) as IncomingRequest,
		{ ...(env as unknown as WorkerEnv), SETTINGS_WRITE_TOKEN: token },
		ctx,
	);
	await waitOnExecutionContext(ctx);
	return res;
}

beforeEach(async () => {
	await env.DB.prepare("DELETE FROM pass").run();
	await env.DB.prepare("DELETE FROM pp_order").run();
});

describe("admin overview", () => {
	it("needs the admin token", async () => {
		expect((await getOverview(undefined)).status).toBe(404);
		expect((await getOverview("secret", "Bearer nope")).status).toBe(401);
	});

	it("counts learners, plans and this month's sales without personal data", async () => {
		const client = new Client();
		const res = await client.post("/api/auth/sign-up/email", { email: `ov-${crypto.randomUUID().slice(0, 8)}@example.com`, password: "honey-pass-123", name: "OV" });
		expect(res.status).toBe(200);
		const id = (await client.me()).id;
		const now = Date.now();
		await env.DB.prepare("INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at) VALUES (?, ?, 'year', 245, ?, ?, ?)")
			.bind(`p-${crypto.randomUUID()}`, id, now, now, now + 365 * 86_400_000)
			.run();
		const out = await getOverview("secret", "Bearer secret");
		expect(out.status).toBe(200);
		const body = (await out.json()) as { users: Record<string, number>; revenue: { month: number; orders: number } };
		expect(body.users.total).toBeGreaterThanOrEqual(1);
		expect(body.users.today).toBeGreaterThanOrEqual(1);
		expect(body.users.paid).toBe(1);
		expect(body.users.trial + body.users.paid + body.users.expired).toBe(body.users.total);
		expect(body.revenue).toMatchObject({ month: 245, orders: 1 });
		expect(JSON.stringify(body)).not.toContain(id);
	});

	it("starts days and months in Bangkok time", () => {
		// 2026-12-31 18:00 UTC is 2027-01-01 01:00 in Bangkok.
		const { day, month } = bangkokStarts(Date.UTC(2026, 11, 31, 18));
		expect(day).toBe(Date.UTC(2026, 11, 31, 17));
		expect(month).toBe(Date.UTC(2026, 11, 31, 17));
	});

	it("aligns grant passes and promo claims as trial in parity with learner list", async () => {
		const now = Date.now();
		const old = now - 45 * 86_400_000;
		const grantId = `ov-grant-${crypto.randomUUID().slice(0, 8)}`;
		const promoId = `ov-promo-${crypto.randomUUID().slice(0, 8)}`;
		const expiredId = `ov-exp-${crypto.randomUUID().slice(0, 8)}`;
		await env.DB.batch([
			env.DB.prepare("DELETE FROM promo_claim"),
			env.DB.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at, is_anonymous) VALUES (?, 'G', ?, 1, ?, ?, 0)").bind(grantId, `${grantId}@example.com`, old, old),
			env.DB.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at, is_anonymous) VALUES (?, 'P', ?, 1, ?, ?, 0)").bind(promoId, `${promoId}@example.com`, old, old),
			env.DB.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at, is_anonymous) VALUES (?, 'E', ?, 1, ?, ?, 0)").bind(expiredId, `${expiredId}@example.com`, old, old),
			env.DB.prepare("INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at) VALUES (?, ?, 'grant', 0, ?, ?, ?)").bind(`g-${grantId}`, grantId, now, now, now + 7 * 86_400_000),
			env.DB.prepare("INSERT INTO promo_claim (user_id, kind, claimed_at, expires_at) VALUES (?, 'promo', ?, ?)").bind(promoId, old, now + 7 * 86_400_000),
			env.DB.prepare("INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at) VALUES (?, ?, 'month', 45, ?, ?, ?)").bind(`x-${expiredId}`, expiredId, old, old, now - 86_400_000),
		]);

		const ovRes = await getOverview("secret", "Bearer secret");
		expect(ovRes.status).toBe(200);
		const ov = (await ovRes.json()) as { users: { paid: number; trial: number; expired: number; total: number } };

		const ctx = createExecutionContext();
		Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
		const lrRes = await worker.fetch(
			new Request(`${ORIGIN}/api/admin/learners`, { headers: { authorization: "Bearer secret" } }) as IncomingRequest,
			{ ...(env as unknown as WorkerEnv), SETTINGS_WRITE_TOKEN: "secret" },
			ctx,
		);
		await waitOnExecutionContext(ctx);
		const lr = (await lrRes.json()) as { counts: { paid: number; trial: number; expired: number; all: number }; rows: { id: string; state: string }[] };
		expect(ov.users.paid).toBe(lr.counts.paid);
		expect(ov.users.trial).toBe(lr.counts.trial);
		expect(ov.users.expired).toBe(lr.counts.expired);
		expect(ov.users.total).toBe(lr.counts.all);
		const byId = new Map(lr.rows.map((r) => [r.id, r.state]));
		expect(byId.get(grantId)).toBe("trial");
		expect(byId.get(promoId)).toBe("trial");
		expect(byId.get(expiredId)).toBe("expired");
	});

	it("enforces ADMIN_READ_TOKEN blast-radius isolation and logs sanitized X-Admin-Operator", async () => {
		const callWith = async (path: string, auth: string | undefined, envOverrides: Record<string, string | undefined>, operator?: string) => {
			const ctx = createExecutionContext();
			Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
			const headers = new Headers();
			if (auth) headers.set("authorization", auth);
			if (operator) headers.set("x-admin-operator", operator);
			const res = await worker.fetch(
				new Request(`${ORIGIN}${path}`, { headers }) as IncomingRequest,
				{ ...(env as unknown as WorkerEnv), ...envOverrides },
				ctx,
			);
			await waitOnExecutionContext(ctx);
			return res;
		};

		const scopedEnv = { SETTINGS_WRITE_TOKEN: "settings-tok", ADMIN_READ_TOKEN: "read-tok" };
		expect((await callWith("/api/admin/overview", "Bearer settings-tok", scopedEnv)).status).toBe(401);
		expect((await callWith("/api/admin/sets/stats", "Bearer settings-tok", scopedEnv)).status).toBe(401);
		expect((await callWith("/api/admin/lessons/stats", "Bearer settings-tok", scopedEnv)).status).toBe(401);
		expect((await callWith("/api/admin/promos/usage", "Bearer settings-tok", scopedEnv)).status).toBe(401);
		expect((await callWith("/api/admin/overview", undefined, { SETTINGS_WRITE_TOKEN: undefined, ADMIN_READ_TOKEN: undefined })).status).toBe(404);

		const logs: string[] = [];
		const spy = vi.spyOn(console, "info").mockImplementation((...args) => {
			logs.push(args.map(String).join(" "));
		});
		try {
			expect((await callWith("/api/admin/overview", "Bearer read-tok", scopedEnv, "lead@beeready.ing")).status).toBe(200);
			expect((await callWith("/api/admin/overview", "Bearer read-tok", scopedEnv, "a".repeat(200))).status).toBe(200);
			expect((await callWith("/api/admin/overview", "Bearer settings-tok", { SETTINGS_WRITE_TOKEN: "settings-tok", ADMIN_READ_TOKEN: undefined })).status).toBe(200);
			logAdminAudit(
				{
					req: {
						method: "GET",
						path: "/api/admin/overview",
						header: (name: string) => (name === "x-admin-operator" ? "lead@beeready.ing\r\nX-Inject: 1" : undefined),
					},
				} as never,
				"overview.read",
			);
		} finally {
			spy.mockRestore();
		}
		const audits = logs.map((l) => JSON.parse(l) as Record<string, unknown>).filter((e) => e.event === "admin_audit");
		expect(audits).toHaveLength(4);
		expect(audits[0]).toMatchObject({ action: "overview.read", operator: "lead@beeready.ing" });
		expect(audits[1]!.operator).toBe("a".repeat(120));
		expect(audits[2]).toMatchObject({ action: "overview.read", operator: "unknown" });
		expect(audits[3]).toMatchObject({ action: "overview.read", operator: "lead@beeready.ingX-Inject: 1" });
		expect(JSON.stringify(audits)).not.toContain("read-tok");
		expect(JSON.stringify(audits)).not.toContain("settings-tok");
	});
});
