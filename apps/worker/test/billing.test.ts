import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Stripe from "stripe";

import { resetPriceCache, stripeFactory } from "../src/billing";
import { type FakeGoogle, createFakeGoogle, mockGoogleCerts, signGoogleIdToken } from "./google";
import { Client, signInGuest } from "./helpers";

const SECRET = "whsec_beeready_test";
const real = new Stripe("sk_test_beeready_fake", { httpClient: Stripe.createFetchHttpClient() });

interface FakeSub {
	id: string;
	status: string;
	customer: string;
	metadata: Record<string, string>;
	trial_end: number | null;
	cancel_at_period_end: boolean;
	items: { data: { price: { id: string }; current_period_end: number }[] };
}

const state = {
	subs: new Map<string, FakeSub>(),
	customersCreated: 0,
	checkoutParams: [] as any[],
	checkoutKeys: [] as string[],
	cancelled: [] as string[],
	customersDeleted: [] as string[],
	orphanCustomer: null as string | null,
	goneCustomers: [] as string[],
	cancelFails: false,
};

function installFakeStripe() {
	const fake = Object.create(real) as Stripe;
	const loose = fake as any;
	loose.customers = {
		retrieve: async (id: string) => {
			if (state.goneCustomers.includes(id)) return { id, deleted: true };
			return { id };
		},
		search: async () => ({ data: state.orphanCustomer ? [{ id: state.orphanCustomer }] : [] }),
		del: async (id: string) => {
			state.customersDeleted.push(id);
			return { id, deleted: true };
		},
		create: async (_p: unknown, o: { idempotencyKey: string }) => {
			state.customersCreated++;
			return { id: `cus_${o.idempotencyKey.length}${o.idempotencyKey.slice(-8)}` };
		},
	};
	loose.checkout = {
		sessions: {
			create: async (p: unknown, o?: { idempotencyKey?: string }) => {
				state.checkoutParams.push(p);
				state.checkoutKeys.push(o?.idempotencyKey ?? "");
				return { id: "cs_test_1", url: "https://checkout.stripe.test/c/cs_test_1" };
			},
		},
	};
	loose.prices = {
		retrieve: async (id: string) => ({ unit_amount: id === "price_yearly_test" ? 149000 : 19900, currency: "thb" }),
	};
	loose.billingPortal = { sessions: { create: async () => ({ url: "https://billing.stripe.test/p/1" }) } };
	loose.subscriptions = {
		retrieve: async (id: string) => state.subs.get(id)!,
		list: async (p: { customer: string; starting_after?: string }) => {
			const all = [...state.subs.values()].filter((x) => x.customer === p.customer && !state.cancelled.includes(x.id));
			// Pages of one, to prove the Worker reads every page.
			const start = p.starting_after ? all.findIndex((x) => x.id === p.starting_after) + 1 : 0;
			return { data: all.slice(start, start + 1), has_more: start + 1 < all.length };
		},
		cancel: async (id: string) => {
			if (state.cancelFails) throw new Error("stripe down");
			state.cancelled.push(id);
		},
	};
	stripeFactory.make = () => fake;
}

async function sendEvent(client: Client, type: string, object: unknown, id = `evt_${crypto.randomUUID()}`) {
	const payload = JSON.stringify({ id, object: "event", type, data: { object } });
	const header = await real.webhooks.generateTestHeaderStringAsync({ payload, secret: SECRET });
	return { id, res: await client.request("POST", "/api/billing/webhook", undefined, { raw: payload, headers: { "stripe-signature": header } }) };
}

let google: FakeGoogle;
beforeAll(async () => {
	google = await createFakeGoogle();
});
beforeEach(() => {
	mockGoogleCerts([google.publicJwk]);
	state.subs.clear();
	state.customersCreated = 0;
	state.checkoutParams = [];
	state.checkoutKeys = [];
	state.cancelled = [];
	state.customersDeleted = [];
	state.orphanCustomer = null;
	state.goneCustomers = [];
	state.cancelFails = false;
	resetPriceCache();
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

function sub(id: string, customer: string, userId: string, over: Partial<FakeSub> = {}): FakeSub {
	return {
		id,
		status: "trialing",
		customer,
		metadata: { user_id: userId },
		trial_end: 2_000_000_000,
		cancel_at_period_end: false,
		items: { data: [{ price: { id: "price_monthly_test" }, current_period_end: 2_000_000_000 }] },
		...over,
	};
}

describe("billing", () => {
	it("needs a signed-in, non-guest user to check out", async () => {
		expect((await new Client().post("/api/billing/checkout", { plan: "monthly" })).status).toBe(401);
		const guest = await signInGuest();
		const res = await guest.post("/api/billing/checkout", { plan: "monthly" });
		expect(res.status).toBe(400);
		expect(res.body.error).toBe("account_required");
	});

	it("starts a hosted subscription Checkout with a 7-day trial and one customer per user", async () => {
		const { client, id } = await signedInUser("co1");
		expect((await client.post("/api/billing/checkout", { plan: "weekly" })).status).toBe(400);
		const a = await client.post("/api/billing/checkout", { plan: "yearly" });
		expect(a.status).toBe(200);
		expect(a.body.url).toBe("https://checkout.stripe.test/c/cs_test_1");
		const p = state.checkoutParams[0];
		expect(p.mode).toBe("subscription");
		expect(p.line_items).toEqual([{ price: "price_yearly_test", quantity: 1 }]);
		expect(p.subscription_data.trial_period_days).toBe(7);
		expect(p.subscription_data.metadata.user_id).toBe(id);
		expect(p.client_reference_id).toBe(id);
		expect(p.payment_method_types).toBeUndefined();
		expect(p.integration_identifier).toMatch(/^beeready_web_[a-z]{8}$/);
		await client.post("/api/billing/checkout", { plan: "monthly" });
		expect(state.customersCreated).toBe(1);
	});

	it("reports whole-baht prices read from Stripe in the status", async () => {
		const { client } = await signedInUser("pr1");
		const status = (await client.get("/api/billing/status")).body;
		expect(status).toMatchObject({ enabled: true, entitled: false, prices: { monthly: 199, yearly: 1490 } });
	});

	it("rejects a webhook with a bad or missing signature", async () => {
		const c = new Client();
		expect((await c.request("POST", "/api/billing/webhook", undefined, { raw: "{}" })).status).toBe(400);
		const bad = await c.request("POST", "/api/billing/webhook", undefined, { raw: "{}", headers: { "stripe-signature": "t=1,v1=abc" } });
		expect(bad.status).toBe(400);
	});

	it("applies a subscription from Stripe, ignores a duplicate, and grants then removes access", async () => {
		const { client, id } = await signedInUser("wh1");
		await client.post("/api/billing/checkout", { plan: "monthly" });
		const cust = (await env.DB.prepare("SELECT stripe_customer_id AS c FROM billing WHERE user_id = ?").bind(id).first<{ c: string }>())!.c;
		state.subs.set("sub_1", sub("sub_1", cust, id));

		const first = await sendEvent(client, "checkout.session.completed", { id: "cs_1", subscription: "sub_1" });
		expect(first.res.status).toBe(200);
		let status = (await client.get("/api/billing/status")).body;
		expect(status).toMatchObject({ enabled: true, entitled: true, status: "trialing", plan: "monthly" });

		// The same event again changes nothing, even if Stripe's data moved on.
		state.subs.set("sub_1", sub("sub_1", cust, id, { status: "canceled" }));
		const dup = await client.request("POST", "/api/billing/webhook", undefined, {
			raw: JSON.stringify({ id: first.id, object: "event", type: "checkout.session.completed", data: { object: { subscription: "sub_1" } } }),
			headers: { "stripe-signature": await real.webhooks.generateTestHeaderStringAsync({ payload: JSON.stringify({ id: first.id, object: "event", type: "checkout.session.completed", data: { object: { subscription: "sub_1" } } }), secret: SECRET }) },
		});
		expect(dup.body.duplicate).toBe(true);
		expect((await client.get("/api/billing/status")).body.status).toBe("trialing");

		// A new event reads the current subscription from Stripe (cancelled): access ends.
		await sendEvent(client, "customer.subscription.deleted", { id: "sub_1" });
		status = (await client.get("/api/billing/status")).body;
		expect(status).toMatchObject({ entitled: false, status: "canceled" });
		// After cancelling, a new Checkout is allowed again.
		expect((await client.post("/api/billing/checkout", { plan: "monthly" })).status).toBe(200);
	});

	it("does not let an old cancelled subscription replace a newer live one", async () => {
		const { client, id } = await signedInUser("wh2");
		await client.post("/api/billing/checkout", { plan: "monthly" });
		const cust = (await env.DB.prepare("SELECT stripe_customer_id AS c FROM billing WHERE user_id = ?").bind(id).first<{ c: string }>())!.c;
		state.subs.set("sub_new", sub("sub_new", cust, id, { status: "active" }));
		await sendEvent(client, "customer.subscription.updated", { id: "sub_new" });
		state.subs.set("sub_old", sub("sub_old", cust, id, { status: "canceled" }));
		await sendEvent(client, "customer.subscription.deleted", { id: "sub_old" });
		expect((await client.get("/api/billing/status")).body).toMatchObject({ entitled: true, status: "active" });
	});

	it("answers 500 (so Stripe retries) when the customer is not saved yet, and rejects a mismatched user", async () => {
		const { client, id } = await signedInUser("wh3");
		state.subs.set("sub_x", sub("sub_x", "cus_unknown", id));
		expect((await sendEvent(client, "customer.subscription.created", { id: "sub_x" })).res.status).toBe(500);
		await client.post("/api/billing/checkout", { plan: "monthly" });
		const cust = (await env.DB.prepare("SELECT stripe_customer_id AS c FROM billing WHERE user_id = ?").bind(id).first<{ c: string }>())!.c;
		state.subs.set("sub_y", sub("sub_y", cust, "someone-else"));
		expect((await sendEvent(client, "customer.subscription.created", { id: "sub_y" })).res.status).toBe(500);
	});

	it("opens the customer portal only for a user with a Stripe customer", async () => {
		const { client } = await signedInUser("po1");
		expect((await client.post("/api/billing/portal")).status).toBe(404);
		await client.post("/api/billing/checkout", { plan: "monthly" });
		const res = await client.post("/api/billing/portal");
		expect(res.body.url).toBe("https://billing.stripe.test/p/1");
	});

	it("includes the billing record, without secrets, in the data export", async () => {
		const { client, id } = await signedInUser("ex1");
		expect((await client.get(`/api/account/export?userId=${id}`)).body.account.billing).toBeNull();
		await client.post("/api/billing/checkout", { plan: "monthly" });
		const exported = (await client.get(`/api/account/export?userId=${id}`)).body.account.billing;
		expect(exported).toMatchObject({ stripeSubscriptionId: null, status: null, cancelAtPeriodEnd: false });
		expect(exported.stripeCustomerId).toMatch(/^cus_/);
	});

	it("refuses Checkout or portal when the page's account is not the session's", async () => {
		const { client } = await signedInUser("ac1");
		expect((await client.post("/api/billing/checkout", { plan: "monthly", userId: "someone-else" })).status).toBe(409);
		expect((await client.post("/api/billing/portal", { userId: "someone-else" })).status).toBe(409);
	});

	it("ends a second live subscription from a double Checkout and keeps the first", async () => {
		const { client, id } = await signedInUser("dup1");
		await client.post("/api/billing/checkout", { plan: "monthly" });
		const cust = (await env.DB.prepare("SELECT stripe_customer_id AS c FROM billing WHERE user_id = ?").bind(id).first<{ c: string }>())!.c;
		state.subs.set("sub_a", sub("sub_a", cust, id));
		await sendEvent(client, "customer.subscription.created", { id: "sub_a" });
		state.subs.set("sub_b", sub("sub_b", cust, id));
		await sendEvent(client, "customer.subscription.created", { id: "sub_b" });
		expect(state.cancelled).toEqual(["sub_b"]);
		const row = await env.DB.prepare("SELECT stripe_subscription_id AS s FROM billing WHERE user_id = ?").bind(id).first<{ s: string }>();
		expect(row!.s).toBe("sub_a");
	});

	it("cancels a live Stripe subscription at deletion even if the webhook never saved its ID", async () => {
		const { client, id } = await signedInUser("del2");
		await client.post("/api/billing/checkout", { plan: "monthly" });
		const cust = (await env.DB.prepare("SELECT stripe_customer_id AS c FROM billing WHERE user_id = ?").bind(id).first<{ c: string }>())!.c;
		state.subs.set("sub_unsaved", sub("sub_unsaved", cust, id));
		const res = await client.post("/api/account/delete", { confirm: "ลบ", userId: id, requestId: crypto.randomUUID() });
		expect(res.status).toBe(200);
		expect(state.cancelled).toEqual(["sub_unsaved"]);
	});

	it("sends the same idempotency key and parameters for a repeated Checkout, so Stripe returns one session", async () => {
		const { client } = await signedInUser("idem1");
		await client.post("/api/billing/checkout", { plan: "monthly" });
		await client.post("/api/billing/checkout", { plan: "monthly" });
		expect(state.checkoutKeys[0]).toBe(state.checkoutKeys[1]);
		expect(state.checkoutKeys[0]).toMatch(/^beeready-checkout-.+-monthly-\d+$/);
		expect(state.checkoutParams[0]).toEqual(state.checkoutParams[1]);
	});

	it("limits Checkout and portal creation per user", async () => {
		const { client } = await signedInUser("rl1");
		const statuses: number[] = [];
		for (let i = 0; i < 12; i++) statuses.push((await client.post("/api/billing/portal")).status);
		expect(statuses).toContain(429);
	});

	it("makes a new Stripe customer when the stored one was erased at Stripe", async () => {
		const { client, id } = await signedInUser("gone");
		await client.post("/api/billing/checkout", { plan: "monthly" });
		const old = (await env.DB.prepare("SELECT stripe_customer_id AS c FROM billing WHERE user_id = ?").bind(id).first<{ c: string }>())!.c;
		state.goneCustomers.push(old);
		expect((await client.post("/api/billing/portal", {})).status).toBe(404);
		expect((await client.post("/api/billing/checkout", { plan: "monthly" })).status).toBe(200);
		expect(new Set(state.checkoutKeys).size).toBe(state.checkoutKeys.length); // the replacement customer gets its own key
		const now = (await env.DB.prepare("SELECT stripe_customer_id AS c FROM billing WHERE user_id = ?").bind(id).first<{ c: string }>())!.c;
		expect(now).not.toBe(old);
	});

	it("deletes a Stripe customer that was created before the mapping was saved", async () => {
		const { client, id } = await signedInUser("orph");
		state.orphanCustomer = "cus_orphan";
		expect((await client.post("/api/account/delete", { confirm: "ลบ", userId: id, requestId: crypto.randomUUID() })).status).toBe(200);
		expect(state.customersDeleted).toEqual(["cus_orphan"]);
	});

	it("cancels every live subscription across Stripe pages at deletion", async () => {
		const { client, id } = await signedInUser("del3");
		await client.post("/api/billing/checkout", { plan: "monthly" });
		const cust = (await env.DB.prepare("SELECT stripe_customer_id AS c FROM billing WHERE user_id = ?").bind(id).first<{ c: string }>())!.c;
		for (const n of ["p1", "p2", "p3"]) state.subs.set(`sub_${n}`, sub(`sub_${n}`, cust, id));
		expect((await client.post("/api/account/delete", { confirm: "ลบ", userId: id, requestId: crypto.randomUUID() })).status).toBe(200);
		expect(state.cancelled.sort()).toEqual(["sub_p1", "sub_p2", "sub_p3"]);
		expect(state.customersDeleted).toEqual([cust]);
	});

	it("cancels the subscription before deleting the account, and keeps the account if Stripe fails", async () => {
		const { client, id } = await signedInUser("del1");
		await client.post("/api/billing/checkout", { plan: "monthly" });
		const cust = (await env.DB.prepare("SELECT stripe_customer_id AS c FROM billing WHERE user_id = ?").bind(id).first<{ c: string }>())!.c;
		state.subs.set("sub_d", sub("sub_d", cust, id, { status: "active" }));
		await sendEvent(client, "customer.subscription.updated", { id: "sub_d" });
		const body = { confirm: "ลบ", userId: id, requestId: crypto.randomUUID() };
		state.cancelFails = true;
		expect((await client.post("/api/account/delete", body)).status).toBe(502);
		expect((await client.get("/api/me")).body.user).toBeTruthy();
		state.cancelFails = false;
		expect((await client.post("/api/account/delete", body)).status).toBe(200);
		expect(state.cancelled).toEqual(["sub_d"]);
		expect(await env.DB.prepare("SELECT 1 FROM billing WHERE user_id = ?").bind(id).first()).toBeNull();
	});
});
