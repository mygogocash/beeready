import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Stripe from "stripe";

import { stripeFactory } from "../src/billing";
import { type FakeGoogle, createFakeGoogle, mockGoogleCerts, signGoogleIdToken } from "./google";
import { Client, signInGuest } from "./helpers";

const SECRET = "whsec_beeready_test";
const real = new Stripe("sk_test_beeready_fake", { httpClient: Stripe.createFetchHttpClient() });
const DAY = 86_400_000;

const state = { checkoutParams: [] as any[], checkoutKeys: [] as string[] };

function installFakeStripe() {
	const fake = Object.create(real) as Stripe;
	const loose = fake as any;
	loose.checkout = {
		sessions: {
			create: async (p: unknown, o?: { idempotencyKey?: string }) => {
				state.checkoutParams.push(p);
				state.checkoutKeys.push(o?.idempotencyKey ?? "");
				return { id: "cs_test_1", url: "https://checkout.stripe.test/c/cs_test_1" };
			},
		},
	};
	stripeFactory.make = () => fake;
}

async function sendEvent(client: Client, type: string, object: unknown) {
	const payload = JSON.stringify({ id: `evt_${crypto.randomUUID()}`, object: "event", type, data: { object } });
	const header = await real.webhooks.generateTestHeaderStringAsync({ payload, secret: SECRET });
	return client.request("POST", "/api/billing/webhook", undefined, { raw: payload, headers: { "stripe-signature": header } });
}

function paid(id: string, userId: string, plan: "month" | "year", amount: number, over: Record<string, unknown> = {}) {
	return {
		id,
		mode: "payment",
		payment_status: "paid",
		currency: "thb",
		amount_total: amount * 100,
		client_reference_id: userId,
		metadata: { user_id: userId, plan },
		...over,
	};
}

let google: FakeGoogle;
beforeAll(async () => {
	google = await createFakeGoogle();
});
beforeEach(async () => {
	mockGoogleCerts([google.publicJwk]);
	state.checkoutParams = [];
	state.checkoutKeys = [];
	await env.DB.prepare("DELETE FROM pass").run();
	await env.DB.prepare("DELETE FROM pass_sale").run();
	installFakeStripe();
});
afterEach(() => vi.restoreAllMocks());

async function signedInUser(tag: string): Promise<{ client: Client; id: string }> {
	const client = new Client();
	const token = await signGoogleIdToken(google, { sub: `4000${tag}`, email: `bill-${tag}@example.com`, name: `Bill ${tag}` });
	const res = await client.post("/api/auth/sign-in/social", { provider: "google", idToken: { token } });
	expect(res.status, JSON.stringify(res.body)).toBe(200);
	return { client, id: (await client.me()).id };
}

async function passes(id: string) {
	return (await env.DB.prepare("SELECT plan, amount_thb, starts_at, expires_at FROM pass WHERE user_id = ? ORDER BY created_at").bind(id).all()).results as { plan: string; amount_thb: number; starts_at: number; expires_at: number }[];
}

describe("pass prices", () => {
	it("shows launch prices and live seat counters without signing in", async () => {
		const res = await new Client().get("/api/billing/status");
		expect(res.status).toBe(200);
		expect(res.body).toMatchObject({
			enabled: true,
			passUntil: null,
			prices: { month: { list: 129, price: 49 }, year: { list: 588, price: 149, tiers: [{ price: 149, size: 50, left: 50 }, { price: 299, size: 150, left: 150 }, { price: 588, size: null, left: null }] } },
		});
	});

	it("moves the year price up as year passes are sold, from the anonymous ledger", async () => {
		const rows = Array.from({ length: 52 }, (_, i) => env.DB.prepare("INSERT INTO pass_sale (id, plan, amount_thb, created_at) VALUES (?, 'year', 149, 1)").bind(`s${i}`));
		await env.DB.batch(rows);
		const body = (await new Client().get("/api/billing/status")).body as { prices: { year: { price: number; tiers: { left: number | null }[] } } };
		expect(body.prices.year.price).toBe(299);
		expect(body.prices.year.tiers.map((t) => t.left)).toEqual([0, 148, null]);
	});
});

describe("checkout", () => {
	it("starts a one-time payment at the price now, with no payment_method_types", async () => {
		const { client, id } = await signedInUser("co1");
		const res = await client.post("/api/billing/checkout", { plan: "year", userId: id });
		expect(res.status, JSON.stringify(res.body)).toBe(200);
		expect(res.body).toMatchObject({ url: "https://checkout.stripe.test/c/cs_test_1", price: 149 });
		const p = state.checkoutParams[0];
		expect(p.mode).toBe("payment");
		expect(p.payment_method_types).toBeUndefined();
		expect(p.line_items[0].price_data).toMatchObject({ currency: "thb", unit_amount: 14_900 });
		expect(p.metadata).toEqual({ user_id: id, plan: "year" });
		expect(p.client_reference_id).toBe(id);
		expect(p.integration_identifier).toMatch(/^beeready_web_[a-z]{8}$/);
	});

	it("charges 49 for a month pass", async () => {
		const { client } = await signedInUser("co2");
		expect(((await client.post("/api/billing/checkout", { plan: "month" })).body as { price: number }).price).toBe(49);
		expect(state.checkoutParams[0].line_items[0].price_data.unit_amount).toBe(4_900);
	});

	it("refuses guests, bad plans, a changed account and signed-out callers", async () => {
		const guest = await signInGuest();
		expect((await guest.post("/api/billing/checkout", { plan: "month" })).status).toBe(400);
		const { client } = await signedInUser("co3");
		expect((await client.post("/api/billing/checkout", { plan: "forever" })).status).toBe(400);
		expect((await client.post("/api/billing/checkout", { plan: "month", userId: "someone-else" })).status).toBe(409);
		expect((await new Client().post("/api/billing/checkout", { plan: "month" })).status).toBe(401);
	});

	it("uses one session for a double click", async () => {
		const { client } = await signedInUser("co4");
		await client.post("/api/billing/checkout", { plan: "month" });
		await client.post("/api/billing/checkout", { plan: "month" });
		expect(new Set(state.checkoutKeys).size).toBe(1);
	});
});

describe("webhook", () => {
	it("rejects a bad signature", async () => {
		const res = await new Client().request("POST", "/api/billing/webhook", undefined, { raw: "{}", headers: { "stripe-signature": "t=1,v1=bad" } });
		expect(res.status).toBe(400);
	});

	it("grants a month pass for a paid session, once", async () => {
		const { client, id } = await signedInUser("wh1");
		const session = paid("cs_a", id, "month", 49);
		expect((await sendEvent(client, "checkout.session.completed", session)).status).toBe(200);
		expect((await sendEvent(client, "checkout.session.completed", session)).status).toBe(200); // redelivery
		const rows = await passes(id);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ plan: "month", amount_thb: 49 });
		expect(rows[0]!.expires_at - rows[0]!.starts_at).toBe(30 * DAY);
		expect(((await new Client().get("/api/billing/status")).body as { prices: { year: { tiers: { left: number | null }[] } } }).prices.year.tiers[0]!.left).toBe(50);
		const sold = await env.DB.prepare("SELECT COUNT(*) AS n FROM pass_sale").first<{ n: number }>();
		expect(sold!.n).toBe(1);
	});

	it("waits for PromptPay: an unpaid completed session grants nothing until the async event", async () => {
		const { client, id } = await signedInUser("wh2");
		await sendEvent(client, "checkout.session.completed", paid("cs_b", id, "year", 149, { payment_status: "unpaid" }));
		expect(await passes(id)).toHaveLength(0);
		await sendEvent(client, "checkout.session.async_payment_succeeded", paid("cs_b", id, "year", 149));
		const rows = await passes(id);
		expect(rows).toHaveLength(1);
		expect(rows[0]!.expires_at - rows[0]!.starts_at).toBe(365 * DAY);
	});

	it("stacks a second pass after the first", async () => {
		const { client, id } = await signedInUser("wh3");
		await sendEvent(client, "checkout.session.completed", paid("cs_c1", id, "month", 49));
		await sendEvent(client, "checkout.session.completed", paid("cs_c2", id, "month", 49));
		const [a, b] = await passes(id);
		expect(b!.starts_at).toBe(a!.expires_at);
		const status = (await client.get("/api/billing/status")).body as { passUntil: number };
		expect(status.passUntil).toBe(b!.expires_at);
	});

	it("ignores sessions that are not paid one-time THB passes", async () => {
		const { client, id } = await signedInUser("wh4");
		await sendEvent(client, "checkout.session.completed", paid("cs_d1", id, "month", 49, { mode: "subscription" }));
		await sendEvent(client, "checkout.session.completed", paid("cs_d2", id, "month", 49, { currency: "usd" }));
		await sendEvent(client, "checkout.session.completed", paid("cs_d3", id, "lifetime" as never, 49));
		expect(await passes(id)).toHaveLength(0);
	});

	it("counts the sale but grants no pass if the account is gone", async () => {
		const { client } = await signedInUser("wh5");
		expect((await sendEvent(client, "checkout.session.completed", paid("cs_e", "no-such-user", "year", 149))).status).toBe(200);
		const sold = await env.DB.prepare("SELECT COUNT(*) AS n FROM pass_sale WHERE id = 'cs_e'").first<{ n: number }>();
		expect(sold!.n).toBe(1);
		expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM pass WHERE id = 'cs_e'").first<{ n: number }>())!.n).toBe(0);
	});

	it("keeps the sale count when the account is deleted", async () => {
		const { client, id } = await signedInUser("wh6");
		await sendEvent(client, "checkout.session.completed", paid("cs_f", id, "year", 149));
		expect((await client.post("/api/account/delete", { confirm: "ลบ", userId: id, requestId: crypto.randomUUID() })).status).toBe(200);
		expect(await passes(id)).toHaveLength(0);
		expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM pass_sale WHERE id = 'cs_f'").first<{ n: number }>())!.n).toBe(1);
	});
});
