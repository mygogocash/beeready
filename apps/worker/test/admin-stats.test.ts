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
});
