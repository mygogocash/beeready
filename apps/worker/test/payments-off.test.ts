import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import Stripe from "stripe";
import { describe, expect, it } from "vitest";

import { billingEnabled } from "../src/billing";
import type { Env } from "../src/env";
import worker from "../src/index";
import { promptpayEnabled } from "../src/promptpay";
import { Client, ORIGIN } from "./helpers";

type WorkerEnv = Parameters<typeof worker.fetch>[1];
type IncomingRequest = Parameters<typeof worker.fetch>[0];

const realStripe = new Stripe("sk_test_beeready_fake", { httpClient: Stripe.createFetchHttpClient() });

async function sendSignedWebhook(type: string, object: unknown, envOverrides: Partial<Env>) {
	const payload = JSON.stringify({ id: `evt_${crypto.randomUUID()}`, object: "event", type, data: { object } });
	const secret = envOverrides.STRIPE_WEBHOOK_SECRET ?? "whsec_beeready_test";
	const sig = await realStripe.webhooks.generateTestHeaderStringAsync({ payload, secret });
	const ctx = createExecutionContext();
	Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
	const res = await worker.fetch(
		new Request(`${ORIGIN}/api/billing/webhook`, {
			method: "POST",
			headers: { "content-type": "application/json", "stripe-signature": sig },
			body: payload,
		}) as IncomingRequest,
		{ ...(env as unknown as WorkerEnv), ...envOverrides } as WorkerEnv,
		ctx,
	);
	await waitOnExecutionContext(ctx);
	return res;
}

// L, 2026-12-22: no money moves through the site. A Stripe key or a PromptPay ID added by mistake must not turn it on.
describe("payments stay off unless PAYMENTS_OPEN is exactly yes", () => {
	const withKeys = (open: string | undefined) => ({ ...(env as unknown as Env), PAYMENTS_OPEN: open }) as Env;

	it("is off with keys present and no switch", () => {
		for (const open of [undefined, "", "true", "1", "YES"]) {
			expect(billingEnabled(withKeys(open))).toBe(false);
			expect(promptpayEnabled(withKeys(open))).toBe(false);
		}
	});

	it("is on only with the explicit switch", () => {
		expect(billingEnabled(withKeys("yes"))).toBe(true);
		expect(promptpayEnabled(withKeys("yes"))).toBe(true);
	});

	it("still processes Stripe refunds, disputes, and async payments while PAYMENTS_OPEN is off (M6)", async () => {
		const client = new Client();
		const signup = await client.post("/api/auth/sign-up/email", {
			email: `poff-${crypto.randomUUID().slice(0, 8)}@example.com`,
			password: "honey-pass-123",
			name: "POFF",
		});
		expect(signup.status).toBe(200);
		const userId = signup.body.user.id as string;
		const now = Date.now();
		await env.DB.batch([
			env.DB.prepare("INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at, payment_intent_id) VALUES (?, ?, 'month', 45, ?, ?, ?, 'pi_poff_ref')").bind(`p_ref_${userId}`, userId, now, now, now + 30 * 86_400_000),
			env.DB.prepare("INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at, payment_intent_id) VALUES (?, ?, 'month', 45, ?, ?, ?, 'pi_poff_dsp')").bind(`p_dsp_${userId}`, userId, now, now, now + 30 * 86_400_000),
		]);

		const pausedEnv: Partial<Env> = { PAYMENTS_OPEN: "off" };
		const ctx = createExecutionContext();
		Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
		const checkoutOff = await worker.fetch(
			new Request(`${ORIGIN}/api/billing/checkout`, {
				method: "POST",
				headers: { "content-type": "application/json", origin: ORIGIN },
				body: JSON.stringify({ plan: "month" }),
			}) as IncomingRequest,
			{ ...(env as unknown as WorkerEnv), ...pausedEnv } as WorkerEnv,
			ctx,
		);
		await waitOnExecutionContext(ctx);
		expect(checkoutOff.status).toBe(503);

		// Refund and dispute webhooks still run while PAYMENTS_OPEN is off.
		const refRes = await sendSignedWebhook("charge.refunded", { payment_intent: "pi_poff_ref", refunded: true, amount_refunded: 4500 }, pausedEnv);
		const dspRes = await sendSignedWebhook("charge.dispute.created", { payment_intent: "pi_poff_dsp" }, pausedEnv);
		expect(refRes.status).toBe(200);
		expect(dspRes.status).toBe(200);
		const revokedCount = await env.DB.prepare("SELECT COUNT(*) AS n FROM pass WHERE user_id = ? AND revoked_at IS NOT NULL").bind(userId).first<{ n: number }>();
		expect(revokedCount?.n).toBe(2);

		// Async payment succeeded also reconciles while PAYMENTS_OPEN is off.
		const asyncRes = await sendSignedWebhook(
			"checkout.session.async_payment_succeeded",
			{
				id: `cs_poff_async_${userId}`,
				mode: "payment",
				payment_status: "paid",
				currency: "thb",
				amount_total: 4500,
				client_reference_id: userId,
				metadata: { user_id: userId, plan: "month" },
			},
			pausedEnv,
		);
		expect(asyncRes.status).toBe(200);
		expect(await env.DB.prepare("SELECT id FROM pass WHERE id = ?").bind(`cs_poff_async_${userId}`).first()).not.toBeNull();

		// Missing Stripe keys still returns 503.
		const noKeys = await sendSignedWebhook("charge.refunded", { payment_intent: "pi_x", refunded: true }, { PAYMENTS_OPEN: "off", STRIPE_WEBHOOK_SECRET: undefined });
		expect(noKeys.status).toBe(503);
	});
});
