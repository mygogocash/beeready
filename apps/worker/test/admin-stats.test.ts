import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { bangkokStarts } from "../src/admin-stats";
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
});
