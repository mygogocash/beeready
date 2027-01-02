import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Stripe from "stripe";

import { grantPassRecord, stripeFactory } from "../src/billing";
import { type FakeGoogle, createFakeGoogle, mockGoogleCerts, signGoogleIdToken } from "./google";
import { Client } from "./helpers";

let google: FakeGoogle;
beforeAll(async () => {
	google = await createFakeGoogle();
});
beforeEach(() => {
	mockGoogleCerts([google.publicJwk]);
	stripeFactory.make = () => Object.create(new Stripe("sk_test_beeready_fake", { httpClient: Stripe.createFetchHttpClient() })) as Stripe;
});
afterEach(() => vi.restoreAllMocks());

async function newUser(tag: string): Promise<{ client: Client; id: string }> {
	const client = new Client();
	const token = await signGoogleIdToken(google, { sub: `5000${tag}`, email: `pick-${tag}@example.com`, name: `Pick ${tag}` });
	const res = await client.post("/api/auth/sign-in/social", { provider: "google", idToken: { token } });
	expect(res.status, JSON.stringify(res.body)).toBe(200);
	return { client, id: (await client.me()).id };
}

const trialOf = async (client: Client) => (await client.get("/api/kru/me")).body.trial;

describe("the plan picked on a package card", () => {
	it("leaves a paid pick with no free days while payment is open, and the free trial returns them", async () => {
		const { client, id } = await newUser("a1");
		expect((await trialOf(client)).hasAccess).toBe(true);
		const res = await client.post("/api/billing/signup-plan", { plan: "year" });
		expect(res.body).toMatchObject({ ok: true, active: true });
		expect(await trialOf(client)).toMatchObject({ hasAccess: false, state: "expired", choosingPlan: "year" });
		// A second pick does not replace the first.
		expect((await client.post("/api/billing/signup-plan", { plan: "month" })).body.active).toBe(true);
		expect((await trialOf(client)).choosingPlan).toBe("year");
		// Choosing the free trial counts the trial from that moment.
		await client.post("/api/billing/signup-plan", { plan: "free" });
		const t = await trialOf(client);
		expect(t.hasAccess).toBe(true);
		expect(t.choosingPlan ?? null).toBeNull();
		expect((await env.DB.prepare("SELECT free_at FROM signup_plan WHERE user_id = ?").bind(id).first<{ free_at: number }>())!.free_at).toBeGreaterThan(0);
	});

	it("a paid pick that pays gets the pass and no trial days on top", async () => {
		const { client, id } = await newUser("a2");
		await client.post("/api/billing/signup-plan", { plan: "month" });
		await grantPassRecord(env, { id: "pi_pick_1", userId: id, plan: "month", amount: 45, paymentIntentId: "pi_pick_1" });
		const t = await trialOf(client);
		expect(t).toMatchObject({ hasAccess: true, state: "paid" });
		expect(t.choosingPlan ?? null).toBeNull();
	});

	it("does not start a free period for someone still choosing, and leaves existing accounts alone", async () => {
		const { client, id } = await newUser("a3");
		await client.post("/api/billing/signup-plan", { plan: "year" });
		await client.get("/api/promo");
		await client.get("/api/access");
		expect(await env.DB.prepare("SELECT 1 FROM promo_claim WHERE user_id = ?").bind(id).first()).toBeNull();
		// An account made long ago is not given a pick.
		const old = await newUser("a4");
		await env.DB.prepare("UPDATE user SET created_at = ? WHERE id = ?").bind(Date.now() - 3 * 86_400_000, old.id).run();
		expect((await old.client.post("/api/billing/signup-plan", { plan: "year" })).body.active).toBe(false);
		expect((await trialOf(old.client)).hasAccess).toBe(true);
	});

	it("ignores the pick while payment is off", async () => {
		const { client } = await newUser("a5");
		await client.post("/api/billing/signup-plan", { plan: "month" });
		const off = { ...env, PAYMENTS_OPEN: "no" } as unknown as typeof env;
		const { isChoosing, signupPick } = await import("../src/signup-plan");
		const pick = await signupPick(env, (await client.me()).id);
		expect(isChoosing(env, pick, false)).toBe(true);
		expect(isChoosing(off, pick, false)).toBe(false);
	});

	it("needs a signed-in account and a known plan, and caps body size at 4 KB", async () => {
		expect((await new Client().post("/api/billing/signup-plan", { plan: "year" })).status).toBe(401);
		const { client } = await newUser("a6");
		expect((await client.post("/api/billing/signup-plan", { plan: "week" })).status).toBe(400);
		expect((await client.request("POST", "/api/billing/signup-plan", undefined, { raw: JSON.stringify({ plan: "year", pad: "x".repeat(4097) }) })).status).toBe(413);
	});

	it("returns 429 when BILLING_LIMIT rejects", async () => {
		const { client } = await newUser("a7");
		const { createExecutionContext, waitOnExecutionContext } = await import("cloudflare:test");
		const worker = (await import("../src/index")).default;
		const { ORIGIN } = await import("./helpers");
		const ctx = createExecutionContext();
		const cookie = [...client.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
		const res = await worker.fetch(
			new Request(`${ORIGIN}/api/billing/signup-plan`, {
				method: "POST",
				headers: { "content-type": "application/json", cookie, origin: ORIGIN },
				body: JSON.stringify({ plan: "free" }),
			}) as Parameters<typeof worker.fetch>[0],
			{ ...(env as unknown as Parameters<typeof worker.fetch>[1]), BILLING_LIMIT: { limit: async () => ({ success: false }) } },
			ctx,
		);
		await waitOnExecutionContext(ctx);
		expect(res.status).toBe(429);
	});
});
