import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { promptpayPayload, slipVerifier } from "../src/promptpay";
import { Client } from "./helpers";

const realRead = slipVerifier.read;
let nextSlip: Awaited<ReturnType<typeof slipVerifier.read>>;

beforeEach(async () => {
	await env.DB.prepare("DELETE FROM pp_order").run();
	await env.DB.prepare("DELETE FROM pass").run();
	await env.DB.prepare("DELETE FROM pass_sale").run();
	slipVerifier.read = async () => nextSlip;
});
afterEach(() => {
	slipVerifier.read = realRead;
});

async function member(tag: string) {
	const client = new Client();
	const email = `pp-${tag}-${crypto.randomUUID().slice(0, 8)}@example.com`;
	const res = await client.post("/api/auth/sign-up/email", { email, password: "honey-pass-123", name: `PP ${tag}` });
	expect(res.status, JSON.stringify(res.body)).toBe(200);
	return { client, id: (await client.me()).id };
}

const slip = (client: Client, id: string) =>
	client.request("POST", `/api/billing/promptpay/${id}/slip`, undefined, { raw: "fake-image-bytes", headers: { "content-type": "image/jpeg" } });

describe("PromptPay payload", () => {
	it("builds a Thai QR payload with amount and a valid CRC", () => {
		const p = promptpayPayload("0812345678", 245);
		expect(p).toContain("0016A000000677010111");
		expect(p).toContain("01130066812345678");
		expect(p).toContain("5406245.00");
		expect(p).toMatch(/6304[0-9A-F]{4}$/);
	});
});

describe("PromptPay orders", () => {
	it("creates an order with a QR, then a matching slip grants the pass", async () => {
		const { client, id } = await member("ok");
		const status = await client.get("/api/billing/status");
		expect(status.body).toMatchObject({ card: true, promptpay: true });
		const order = await client.post("/api/billing/promptpay", { plan: "year" });
		expect(order.status).toBe(200);
		expect(order.body.qrSvg).toContain("<svg");
		expect(order.body).toMatchObject({ plan: "year", status: "open" });
		nextSlip = { ok: true, slip: { transRef: "T1", amount: order.body.amount, paidAt: Date.now(), receiver: ["xxx-xxx-5678"] } };
		const res = await slip(client, order.body.id);
		expect(res.status).toBe(200);
		expect(res.body.status).toBe("paid");
		expect(res.body.passUntil).toBeGreaterThan(Date.now() + 364 * 86_400_000);
		const rows = await env.DB.prepare("SELECT plan FROM pass WHERE user_id = ?").bind(id).all();
		expect(rows.results).toHaveLength(1);
		const history = await client.get("/api/billing/history");
		expect(history.body.rows).toHaveLength(1);
		expect(history.body.rows[0]).toMatchObject({ plan: "year", method: "promptpay", refunded: false });
		expect(history.body.rows[0].receiptNo).toMatch(/^BR-25\d\d-\d{6}$/);
		// Sending the same slip for a second order is refused.
		const again = await client.post("/api/billing/promptpay", { plan: "year" });
		const dup = await slip(client, again.body.id);
		expect(dup.body).toMatchObject({ status: "rejected", reason: "duplicate" });
	});

	it("rejects a wrong amount or receiver, then the learner can ask the team", async () => {
		const { client } = await member("ng");
		const order = await client.post("/api/billing/promptpay", { plan: "month" });
		nextSlip = { ok: true, slip: { transRef: "T2", amount: 4.5, paidAt: Date.now(), receiver: ["xxx-xxx-5678"] } };
		expect((await slip(client, order.body.id)).body).toMatchObject({ status: "rejected", reason: "amount", slipAmount: 4.5 });
		nextSlip = { ok: true, slip: { transRef: "T3", amount: order.body.amount, paidAt: Date.now(), receiver: ["xxx-xxx-9999"] } };
		expect((await slip(client, order.body.id)).body).toMatchObject({ status: "rejected", reason: "receiver" });
		nextSlip = { ok: true, slip: { transRef: "T4", amount: order.body.amount, paidAt: Date.now() - 3_600_000, receiver: ["5678"] } };
		expect((await slip(client, order.body.id)).body).toMatchObject({ status: "rejected", reason: "too_old" });
		const review = await client.post(`/api/billing/promptpay/${order.body.id}/review`, {});
		expect(review.body.status).toBe("review");
	});

	it("sends the slip to the team when no slip API is set", async () => {
		const { client } = await member("rv");
		const order = await client.post("/api/billing/promptpay", { plan: "month" });
		nextSlip = { ok: false, reason: "unavailable" };
		expect((await slip(client, order.body.id)).body.status).toBe("review");
	});

	it("keeps orders private and checks the image", async () => {
		const { client } = await member("own");
		const other = await member("other");
		const order = await client.post("/api/billing/promptpay", { plan: "month" });
		expect((await other.client.get(`/api/billing/promptpay/${order.body.id}`)).status).toBe(404);
		const bad = await client.request("POST", `/api/billing/promptpay/${order.body.id}/slip`, undefined, { raw: "x", headers: { "content-type": "text/plain" } });
		expect(bad.status).toBe(415);
		expect((await new Client().post("/api/billing/promptpay", { plan: "month" })).status).toBe(401);
	});
});
