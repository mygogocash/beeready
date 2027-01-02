import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Stripe from "stripe";

import { listLearners } from "../src/admin-learners";
import { stripeFactory } from "../src/billing";
import { type FakeGoogle, createFakeGoogle, mockGoogleCerts, signGoogleIdToken } from "./google";
import { deleteUsersStatements } from "../src/user-deletion";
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
	loose.charges = {
		retrieve: async (id: string) => ({ id, payment_method_details: { type: id === "ch_pp" ? "promptpay" : "card" } }),
	};
	loose.paymentIntents = {
		create: async (p: unknown) => {
			state.checkoutParams.push(p);
			return { id: "pi_test_1", client_secret: "pi_test_1_secret_x" };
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
	const id = (await client.me()).id;
	await env.DB.prepare("INSERT OR IGNORE INTO kru_username (handle, user_id, created_at) VALUES (?, ?, ?)").bind(`bill_${tag}`, id, Date.now()).run();
	return { client, id };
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
			prices: { month: { list: 45, price: 45 }, year: { list: 540, price: 245 } },
		});
	});

});

describe("checkout", () => {
	it("refuses card checkout and intent for an account with no username", async () => {
		const client = new Client();
		const token = await signGoogleIdToken(google, { sub: "4000nou", email: "bill-nou@example.com", name: "Bill nou" });
		expect((await client.post("/api/auth/sign-in/social", { provider: "google", idToken: { token } })).status).toBe(200);
		for (const path of ["/api/billing/checkout", "/api/billing/intent"]) {
			const res = await client.post(path, { plan: "month" });
			expect(res.status, path).toBe(409);
			expect(res.body).toEqual({ error: "username_required" });
		}
		expect(state.checkoutParams).toHaveLength(0);
	});

	it("starts a one-time payment at the price now, with no payment_method_types", async () => {
		const { client, id } = await signedInUser("co1");
		const res = await client.post("/api/billing/checkout", { plan: "year", userId: id });
		expect(res.status, JSON.stringify(res.body)).toBe(200);
		expect(res.body).toMatchObject({ url: "https://checkout.stripe.test/c/cs_test_1", price: 245 });
		const p = state.checkoutParams[0];
		expect(p.mode).toBe("payment");
		expect(p.payment_method_types).toBeUndefined();
		expect(p.line_items[0].price_data).toMatchObject({ currency: "thb", unit_amount: 24_500 });
		expect(p.metadata).toEqual({ user_id: id, plan: "year" });
		expect(p.client_reference_id).toBe(id);
		expect(p.integration_identifier).toMatch(/^beeready_web_[a-z]{8}$/);
	});

	it("charges 45 for a month pass", async () => {
		const { client } = await signedInUser("co2");
		expect(((await client.post("/api/billing/checkout", { plan: "month" })).body as { price: number }).price).toBe(45);
		expect(state.checkoutParams[0].line_items[0].price_data.unit_amount).toBe(4_500);
	});

	it("refuses guests, bad plans, a changed account and signed-out callers", async () => {
		const guest = await signInGuest();
		expect((await guest.post("/api/billing/checkout", { plan: "month" })).status).toBe(400);
		const { client } = await signedInUser("co3");
		expect((await client.post("/api/billing/checkout", { plan: "forever" })).status).toBe(400);
		expect((await client.post("/api/billing/checkout", { plan: "month", userId: "someone-else" })).status).toBe(409);
		expect((await new Client().post("/api/billing/checkout", { plan: "month" })).status).toBe(401);
	});

	it("uses one session for a double click with the same checkoutKey, and distinct keys otherwise", async () => {
		const { client } = await signedInUser("co4");
		const key = crypto.randomUUID();
		await client.post("/api/billing/checkout", { plan: "month", checkoutKey: key });
		await client.post("/api/billing/checkout", { plan: "month", checkoutKey: key });
		expect(new Set(state.checkoutKeys).size).toBe(1);
		expect(state.checkoutKeys[0]).toContain(key);

		await client.post("/api/billing/checkout", { plan: "month" });
		await client.post("/api/billing/checkout", { plan: "month" });
		expect(new Set(state.checkoutKeys).size).toBe(3);
	});

	it("omits customer_email for placeholder LINE addresses and allowlists returnTo", async () => {
		const { client, id } = await signedInUser("co5");
		await env.DB.prepare("UPDATE user SET email = ? WHERE id = ?").bind(`line-${id}@line.beeready.invalid`, id).run();
		const res = await client.post("/api/billing/checkout", { plan: "year", returnTo: "/kru/plans" });
		expect(res.status, JSON.stringify(res.body)).toBe(200);
		expect(state.checkoutParams[0].customer_email).toBeUndefined();
		expect(state.checkoutParams[0].success_url).toMatch(/\/kru\/plans\?checkout=success$/);
		expect(state.checkoutParams[0].cancel_url).toMatch(/\/kru\/plans\?checkout=cancel$/);

		expect((await client.post("/api/billing/checkout", { plan: "year", returnTo: "https://evil.example" })).status).toBe(400);
		expect((await client.post("/api/billing/checkout", { plan: "year", checkoutKey: "not-a-uuid" })).status).toBe(400);
	});

	it("returns 502 with structured log when Stripe throws", async () => {
		const { client } = await signedInUser("co6");
		const fake = Object.create(real) as Stripe;
		(fake as any).checkout = {
			sessions: {
				create: async () => {
					const err = new Error("secret leak sk_live_123 bill@example.com") as Error & { type: string; code: string; statusCode: number };
					err.type = "StripeAPIError";
					err.code = "api_error";
					err.statusCode = 500;
					throw err;
				},
			},
		};
		stripeFactory.make = () => fake;
		const errLog = vi.spyOn(console, "error");
		const res = await client.post("/api/billing/checkout", { plan: "month" });
		expect(res.status).toBe(502);
		expect(res.body).toEqual({ error: "stripe_error" });
		const logged = errLog.mock.calls.map((c) => String(c[0])).join("\n");
		expect(logged).toContain("stripe_checkout_failed");
		expect(logged).not.toContain("sk_live_123");
		expect(logged).not.toContain("bill@example.com");
	});
});

describe("webhook", () => {
	it("rejects a bad signature", async () => {
		const res = await new Client().request("POST", "/api/billing/webhook", undefined, { raw: "{}", headers: { "stripe-signature": "t=1,v1=bad" } });
		expect(res.status).toBe(400);
	});

	it("grants a month pass for a paid session, once", async () => {
		const { client, id } = await signedInUser("wh1");
		const session = paid("cs_a", id, "month", 45);
		expect((await sendEvent(client, "checkout.session.completed", session)).status).toBe(200);
		expect((await sendEvent(client, "checkout.session.completed", session)).status).toBe(200); // redelivery
		const rows = await passes(id);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ plan: "month", amount_thb: 45 });
		expect(rows[0]!.expires_at - rows[0]!.starts_at).toBe(30 * DAY);
		const sold = await env.DB.prepare("SELECT COUNT(*) AS n FROM pass_sale").first<{ n: number }>();
		expect(sold!.n).toBe(1);
	});

	it("waits for PromptPay: an unpaid completed session grants nothing until the async event", async () => {
		const { client, id } = await signedInUser("wh2");
		await sendEvent(client, "checkout.session.completed", paid("cs_b", id, "year", 245, { payment_status: "unpaid" }));
		expect(await passes(id)).toHaveLength(0);
		await sendEvent(client, "checkout.session.async_payment_succeeded", paid("cs_b", id, "year", 245));
		const rows = await passes(id);
		expect(rows).toHaveLength(1);
		expect(rows[0]!.expires_at - rows[0]!.starts_at).toBe(365 * DAY);
	});

	it("stacks a second pass after the first", async () => {
		const { client, id } = await signedInUser("wh3");
		await sendEvent(client, "checkout.session.completed", paid("cs_c1", id, "month", 45));
		await sendEvent(client, "checkout.session.completed", paid("cs_c2", id, "month", 45));
		const [a, b] = await passes(id);
		expect(b!.starts_at).toBe(a!.expires_at);
		const status = (await client.get("/api/billing/status")).body as { passUntil: number };
		expect(status.passUntil).toBe(b!.expires_at);
	});

	it("ignores sessions that are not paid one-time THB passes or have zero amount", async () => {
		const { client, id } = await signedInUser("wh4");
		await sendEvent(client, "checkout.session.completed", paid("cs_d1", id, "month", 45, { mode: "subscription" }));
		await sendEvent(client, "checkout.session.completed", paid("cs_d2", id, "month", 45, { currency: "usd" }));
		await sendEvent(client, "checkout.session.completed", paid("cs_d3", id, "lifetime" as never, 45));
		await sendEvent(client, "checkout.session.completed", paid("cs_d4", id, "month", 0));
		expect(await passes(id)).toHaveLength(0);
	});

	it("stores payment_intent_id and revokes passes on charge.refunded and charge.dispute.created", async () => {
		const { client, id } = await signedInUser("wh_rev");
		await sendEvent(client, "checkout.session.completed", paid("cs_r1", id, "month", 45, { payment_intent: "pi_refund_1" }));
		await sendEvent(client, "checkout.session.completed", paid("cs_r2", id, "month", 45, { payment_intent: { id: "pi_dispute_2" } }));
		const stored = (await env.DB.prepare("SELECT id, payment_intent_id, revoked_at FROM pass WHERE user_id = ? ORDER BY id").bind(id).all()).results as {
			id: string;
			payment_intent_id: string | null;
			revoked_at: number | null;
		}[];
		expect(stored.map((r) => [r.id, r.payment_intent_id, r.revoked_at])).toEqual([
			["cs_r1", "pi_refund_1", null],
			["cs_r2", "pi_dispute_2", null],
		]);

		// Unrefunded charge event should not revoke.
		await sendEvent(client, "charge.refunded", { payment_intent: "pi_refund_1", refunded: false, amount_refunded: 0 });
		expect(((await client.get("/api/billing/status")).body as { passUntil: number | null }).passUntil).not.toBeNull();

		// Refund revokes pi_refund_1, dispute revokes pi_dispute_2.
		await sendEvent(client, "charge.refunded", { payment_intent: "pi_refund_1", refunded: false, amount_refunded: 4500 });
		await sendEvent(client, "charge.dispute.created", { payment_intent: "pi_dispute_2" });
		expect(((await client.get("/api/billing/status")).body as { passUntil: number | null }).passUntil).toBeNull();
		const revoked = (await env.DB.prepare("SELECT COUNT(*) AS n FROM pass WHERE user_id = ? AND revoked_at IS NOT NULL").bind(id).first<{ n: number }>())!.n;
		expect(revoked).toBe(2);
	});

	it("returns 413 for oversized webhook and checkout bodies", async () => {
		const { client } = await signedInUser("wh_big");
		const bigWebhook = "x".repeat(256 * 1024 + 10);
		const whRes = await client.request("POST", "/api/billing/webhook", undefined, {
			raw: bigWebhook,
			headers: { "stripe-signature": "t=1,v1=sig" },
		});
		expect(whRes.status).toBe(413);

		const bigCheckout = JSON.stringify({ plan: "month", pad: "a".repeat(64 * 1024 + 10) });
		const coRes = await client.request("POST", "/api/billing/checkout", undefined, { raw: bigCheckout });
		expect(coRes.status).toBe(413);
	});

	it("counts the sale but grants no pass if the account is gone", async () => {
		const { client } = await signedInUser("wh5");
		expect((await sendEvent(client, "checkout.session.completed", paid("cs_e", "no-such-user", "year", 245))).status).toBe(200);
		const sold = await env.DB.prepare("SELECT COUNT(*) AS n FROM pass_sale WHERE id = 'cs_e'").first<{ n: number }>();
		expect(sold!.n).toBe(1);
		expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM pass WHERE id = 'cs_e'").first<{ n: number }>())!.n).toBe(0);
	});

	it("keeps the sale count when the account is deleted", async () => {
		const { client, id } = await signedInUser("wh6");
		await sendEvent(client, "checkout.session.completed", paid("cs_f", id, "year", 245));
		expect((await client.post("/api/account/delete", { confirm: "ลบ", userId: id, requestId: crypto.randomUUID() })).status).toBe(200);
		expect(await passes(id)).toHaveLength(0);
		expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM pass_sale WHERE id = 'cs_f'").first<{ n: number }>())!.n).toBe(1);
	});
});

describe("in-app Payment Element", () => {
	it("leaves PromptPay out of the card form and keeps its own idempotency key", async () => {
		const { client, id } = await signedInUser("card0");
		const checkoutKey = crypto.randomUUID();
		expect((await client.post("/api/billing/intent", { plan: "month", userId: id, checkoutKey })).status).toBe(200);
		expect((await client.post("/api/billing/intent", { plan: "month", userId: id, checkoutKey, method: "card" })).status).toBe(200);
		expect(state.checkoutParams.at(-1)).toMatchObject({ automatic_payment_methods: { enabled: true }, excluded_payment_method_types: ["promptpay"] });
		expect(state.checkoutParams.at(-1).payment_method_types).toBeUndefined();
		expect((await client.post("/api/billing/intent", { plan: "month", userId: id, method: "promptpay" })).status).toBe(400);
	});

	it("saves the typed e-mail as a contact only: receipt, admin, export; never a sign-in address; gone with the account", async () => {
		const owner = await signedInUser("mailowner");
		const { client, id } = await signedInUser("nomail");
		const taken = (await env.DB.prepare("SELECT email FROM user WHERE id = ?").bind(owner.id).first<{ email: string }>())!.email;
		const placeholder = `${id.toLowerCase()}@line.beeready.invalid`;
		await env.DB.prepare("UPDATE user SET email = ? WHERE id = ?").bind(placeholder, id).run();
		for (const email of ["", "nope", "a b@example.com", "x@line.beeready.invalid", `${"a".repeat(250)}@example.com`]) {
			expect((await client.request("PUT", "/api/billing/email", { email })).status).toBe(400);
		}
		expect((await new Client().request("PUT", "/api/billing/email", { email: "a@example.com" })).status).toBe(401);
		expect((await client.request("PUT", "/api/billing/email", { email: "first@example.com" })).status).toBe(200);
		// An address that belongs to somebody else is only kept as text: neither account changes.
		expect((await client.request("PUT", "/api/billing/email", { email: ` ${taken} ` })).status).toBe(200);
		expect((await env.DB.prepare("SELECT email FROM pay_email WHERE user_id = ?").bind(id).all()).results).toEqual([{ email: taken }]);
		expect((await env.DB.prepare("SELECT email, email_verified FROM user WHERE id = ?").bind(id).first())).toMatchObject({ email: placeholder });
		expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM user WHERE email = ?").bind(taken).first<{ n: number }>())!.n).toBe(1);

		expect((await client.post("/api/billing/intent", { plan: "month", userId: id })).status).toBe(200);
		expect(state.checkoutParams.at(-1).receipt_email).toBe(taken);
		const found = await listLearners(env as never, { search: taken });
		expect(found.rows.find((r) => r.id === id)).toMatchObject({ email: null, payEmail: taken });

		await env.DB.batch(deleteUsersStatements(env.DB, "?", [id]));
		expect(await env.DB.prepare("SELECT 1 FROM pay_email WHERE user_id = ?").bind(id).first()).toBeNull();
	});

	it("creates an automatic_payment_methods intent (card & Stripe PromptPay) and the webhook grants the pass once", async () => {
		const { client, id } = await signedInUser("card1");
		const res = await client.post("/api/billing/intent", { plan: "year", userId: id });
		expect(res.status, JSON.stringify(res.body)).toBe(200);
		expect(res.body).toMatchObject({ clientSecret: "pi_test_1_secret_x", publishableKey: "pk_test_beeready_fake" });
		expect(state.checkoutParams[0]).toMatchObject({
			currency: "thb",
			automatic_payment_methods: { enabled: true },
			metadata: { user_id: id, plan: "year", source: "element" },
		});
		expect(state.checkoutParams[0].allowed_payment_method_types).toBeUndefined();
		expect(state.checkoutParams[0].excluded_payment_method_types).toBeUndefined();
		const pi = {
			id: "pi_promptpay_1",
			object: "payment_intent",
			status: "succeeded",
			currency: "thb",
			amount_received: res.body.price * 100,
			payment_method_types: ["promptpay"],
			latest_charge: "ch_pp",
			metadata: { user_id: id, plan: "year", source: "element" },
		};
		expect((await sendEvent(client, "payment_intent.succeeded", pi)).status).toBe(200);
		expect((await sendEvent(client, "payment_intent.succeeded", pi)).status).toBe(200);
		expect(await passes(id)).toHaveLength(1);
		const hist = await client.request("GET", "/api/billing/history");
		expect(hist.body.rows[0].method).toBe("promptpay");
		// Checkout-session intents carry no source: they are granted by the session event, not here.
		await sendEvent(client, "payment_intent.succeeded", { ...pi, id: "pi_card_2", metadata: { user_id: id, plan: "year" } });
		expect(await passes(id)).toHaveLength(1);
	});
});

describe("hardening: payment method lookup and stacked pass revocation", () => {
	it("resolves actual Stripe charge method (promptpay vs card) on checkout.session.completed", async () => {
		const { client, id } = await signedInUser("pm_res");
		const fake = Object.create(real) as Stripe;
		(fake as any).paymentIntents = {
			retrieve: async (piId: string) => ({
				id: piId,
				latest_charge: { id: "ch_x", payment_method_details: { type: piId === "pi_pp_sess" ? "promptpay" : "card" } },
			}),
		};
		stripeFactory.make = () => fake;
		await sendEvent(client, "checkout.session.completed", paid("cs_pm_pp", id, "month", 45, { payment_intent: "pi_pp_sess" }));
		await sendEvent(client, "checkout.session.completed", paid("cs_pm_card", id, "month", 45, { payment_intent: "pi_card_sess" }));
		const rows = (await env.DB.prepare("SELECT id, method FROM pass WHERE user_id = ? ORDER BY id").bind(id).all()).results as { id: string; method: string | null }[];
		expect(rows).toEqual([
			{ id: "cs_pm_card", method: "card" },
			{ id: "cs_pm_pp", method: "promptpay" },
		]);
	});

	it("shifts subsequent stacked passes backward when an earlier pass is revoked without shifting gapped passes", async () => {
		const { client, id } = await signedInUser("shift");
		const t0 = Date.now();
		await env.DB.batch([
			env.DB.prepare("INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at, payment_intent_id) VALUES (?, ?, 'month', 45, ?, ?, ?, 'pi_s1')").bind("p_s1", id, t0, t0, t0 + 30 * DAY),
			env.DB.prepare("INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at, payment_intent_id) VALUES (?, ?, 'month', 45, ?, ?, ?, 'pi_s2')").bind("p_s2", id, t0 + 1, t0 + 30 * DAY, t0 + 60 * DAY),
			env.DB.prepare("INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at, payment_intent_id) VALUES (?, ?, 'year', 245, ?, ?, ?, 'pi_s3')").bind("p_s3", id, t0 + 2, t0 + 60 * DAY, t0 + 425 * DAY),
			env.DB.prepare("INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at, payment_intent_id) VALUES (?, ?, 'month', 45, ?, ?, ?, 'pi_gap')").bind("p_gap", id, t0 + 3, t0 + 500 * DAY, t0 + 530 * DAY),
		]);
		await sendEvent(client, "charge.refunded", { payment_intent: "pi_s1", refunded: true, amount_refunded: 4500 });
		const rows = (await env.DB.prepare("SELECT id, starts_at, expires_at, revoked_at FROM pass WHERE user_id = ? ORDER BY starts_at, id").bind(id).all()).results as {
			id: string;
			starts_at: number;
			expires_at: number;
			revoked_at: number | null;
		}[];
		expect(rows.find((r) => r.id === "p_s1")!.revoked_at).not.toBeNull();
		expect(rows.find((r) => r.id === "p_s2")).toMatchObject({ starts_at: t0, expires_at: t0 + 30 * DAY, revoked_at: null });
		expect(rows.find((r) => r.id === "p_s3")).toMatchObject({ starts_at: t0 + 30 * DAY, expires_at: t0 + 395 * DAY, revoked_at: null });
		expect(rows.find((r) => r.id === "p_gap")).toMatchObject({ starts_at: t0 + 500 * DAY, expires_at: t0 + 530 * DAY, revoked_at: null });
	});

	it("blocks out-of-order pass grant when charge.refunded or charge.dispute.created arrives first", async () => {
		const { client, id } = await signedInUser("ooo_rev");
		await sendEvent(client, "charge.refunded", { payment_intent: "pi_ooo_1", refunded: true, amount_refunded: 4500 });
		await sendEvent(client, "charge.dispute.created", { payment_intent: "pi_ooo_2" });

		const r1 = await env.DB.prepare("SELECT payment_intent_id FROM revoked_payment_intent WHERE payment_intent_id IN ('pi_ooo_1', 'pi_ooo_2') ORDER BY payment_intent_id").all<{ payment_intent_id: string }>();
		expect(r1.results.map((r) => r.payment_intent_id)).toEqual(["pi_ooo_1", "pi_ooo_2"]);

		await sendEvent(client, "checkout.session.completed", paid("cs_ooo_1", id, "month", 45, { payment_intent: "pi_ooo_1" }));
		await sendEvent(client, "payment_intent.succeeded", {
			id: "pi_ooo_2",
			object: "payment_intent",
			status: "succeeded",
			currency: "thb",
			amount_received: 24_500,
			latest_charge: "ch_pp",
			metadata: { user_id: id, plan: "year", source: "element" },
		});
		expect(await passes(id)).toHaveLength(0);
		expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM pass_sale WHERE id IN ('cs_ooo_1', 'pi_ooo_2')").first<{ n: number }>())!.n).toBe(0);
	});
});
