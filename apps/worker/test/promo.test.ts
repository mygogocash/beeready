import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type FakeGoogle, createFakeGoogle, mockGoogleCerts, signGoogleIdToken } from "./google";
import { Client, signInGuest } from "./helpers";

let google: FakeGoogle;
beforeAll(async () => {
	google = await createFakeGoogle();
});
beforeEach(async () => {
	mockGoogleCerts([google.publicJwk]);
	await env.DB.prepare("DELETE FROM promo_claim").run();
});

async function user(tag: string): Promise<Client> {
	const client = new Client();
	const token = await signGoogleIdToken(google, { sub: `5000${tag}`, email: `promo-${tag}@example.com`, name: `Promo ${tag}` });
	const res = await client.post("/api/auth/sign-in/social", { provider: "google", idToken: { token } });
	expect(res.status, JSON.stringify(res.body)).toBe(200);
	return client;
}

// PROMO_SPOTS is "3" and PROMO_DAYS "60" in the test mode of cloudflare.config.ts.
describe("launch promo", () => {
	it("shows the counter to anyone, without signing in", async () => {
		const res = await new Client().get("/api/promo");
		expect(res.status).toBe(200);
		expect(res.body).toMatchObject({ spots: 3, left: 3, days: 60, trialDays: 30, mine: null });
	});

	it("hides claims from a mismatched page and from a signed-out view", async () => {
		const c = await user("m");
		expect(((await c.get("/api/promo")).body as { mine: unknown }).mine).not.toBeNull();
		expect(((await c.get("/api/promo?userId=someone-else")).body as { mine: unknown }).mine).toBeNull();
		expect(((await c.get("/api/promo?guest=1")).body as { mine: unknown }).mine).toBeNull();
	});

	it("starts the free period at the first signed-in visit: 60 days for the first spots, then the 30-day trial, once per user", async () => {
		const clients = [await user("a"), await user("b"), await user("c"), await user("d")];
		const day = 86_400_000;
		for (let i = 0; i < 3; i++) {
			const res = await clients[i]!.get("/api/promo?ref=Poster-1");
			expect(res.body.mine).toMatchObject({ kind: "promo", active: true });
			expect(res.body.mine.expiresAt - Date.now()).toBeGreaterThan(59 * day);
			expect(res.body.left).toBe(2 - i);
		}
		const late = await clients[3]!.get("/api/promo");
		expect(late.body.left).toBe(0);
		expect(late.body.mine.kind).toBe("trial");
		expect(late.body.mine.expiresAt - Date.now()).toBeLessThan(31 * day);
		// Visiting again changes nothing.
		const again = await clients[0]!.get("/api/promo");
		expect(again.body.mine.kind).toBe("promo");
		expect(again.body.left).toBe(0);
	});

	it("stores a clean ref and drops a bad one", async () => {
		await (await user("r1")).get("/api/promo?ref=" + encodeURIComponent("  QR-Poster_2 "));
		await (await user("r2")).get("/api/promo?ref=" + encodeURIComponent("<script>x"));
		const rows = (await env.DB.prepare("SELECT ref FROM promo_claim ORDER BY claimed_at, ref").all<{ ref: string | null }>()).results.map((r) => r.ref);
		expect(rows.sort()).toEqual([null, "qr-poster_2"]);
	});

	it("gives guests and signed-out visitors the counter only", async () => {
		const guest = await signInGuest();
		const res = await guest.get("/api/promo");
		expect(res.body).toMatchObject({ left: 3, mine: null });
		expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM promo_claim").first<{ n: number }>())!.n).toBe(0);
	});

	it("never gives more spots than exist when visits race", async () => {
		const clients = await Promise.all(["x1", "x2", "x3", "x4", "x5", "x6"].map(user));
		await Promise.all(clients.map((c) => c.get("/api/promo")));
		const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM promo_claim WHERE kind = 'promo'").first<{ n: number }>();
		expect(n!.n).toBe(3);
	});

	it("does not write a promo claim on cross-site GET requests", async () => {
		const c = await user("cs1");
		const res = await c.request("GET", "/api/promo?ref=evil", undefined, { headers: { "sec-fetch-site": "cross-site" } });
		expect(res.status).toBe(200);
		expect((res.body as { mine: unknown }).mine).toBeNull();
		expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM promo_claim").first<{ n: number }>())!.n).toBe(0);
	});

	it("does not consume a promo spot for a paying customer with signup_plan free_at IS NULL (WSEC-22)", async () => {
		const c = await user("paid_sp");
		const id = (await c.me()).id;
		const now = Date.now();
		await env.DB.batch([
			env.DB.prepare("INSERT INTO signup_plan (user_id, plan, created_at, free_at) VALUES (?, 'year', ?, NULL)").bind(id, now),
			env.DB.prepare("INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at) VALUES (?, ?, 'year', 245, ?, ?, ?)").bind(`p-${id}`, id, now, now, now + 365 * 86_400_000),
		]);
		const res = await c.get("/api/promo");
		expect(res.status).toBe(200);
		expect(res.body).toMatchObject({ left: 3, mine: null });
		expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM promo_claim WHERE user_id = ?").bind(id).first<{ n: number }>())!.n).toBe(0);
	});
});
