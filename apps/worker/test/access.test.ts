import { env } from "cloudflare:workers";
import type { AccessResponse } from "@beeready/shared";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type FakeGoogle, createFakeGoogle, mockGoogleCerts, signGoogleIdToken } from "./google";
import { Client, answersFor, attempt, exam, mock1Pack, signInGuest, unit } from "./helpers";

// The test config has the paywall off (so the rest of the suite is unlimited); these tests switch it on.
const settings = env as unknown as { PAYWALL?: string };
let google: FakeGoogle;
beforeAll(async () => {
	google = await createFakeGoogle();
});
beforeEach(async () => {
	mockGoogleCerts([google.publicJwk]);
	settings.PAYWALL = "on";
	await env.DB.prepare("DELETE FROM promo_claim").run();
	await env.DB.prepare("DELETE FROM pass").run();
});
afterEach(() => {
	settings.PAYWALL = "off";
});

async function user(tag: string): Promise<{ client: Client; id: string }> {
	const client = new Client();
	const token = await signGoogleIdToken(google, { sub: `6000${tag}`, email: `acc-${tag}@example.com`, name: `Acc ${tag}` });
	const res = await client.post("/api/auth/sign-in/social", { provider: "google", idToken: { token } });
	expect(res.status, JSON.stringify(res.body)).toBe(200);
	return { client, id: (await client.me()).id };
}

const lesson = (setId: string) => attempt("lesson", setId, answersFor(unit(setId).questionIds));

describe("access", () => {
	it("is open when the paywall is off", async () => {
		settings.PAYWALL = "off";
		const guest = await signInGuest();
		expect((await guest.get<AccessResponse>("/api/access")).body).toMatchObject({ entitled: true, source: "open", mocksLocked: false });
	});

	it("gives a new account its free period, tagged with the link it came from", async () => {
		const { client } = await user("a1");
		const res = await client.get<AccessResponse>("/api/access?ref=poster9");
		expect(res.body).toMatchObject({ entitled: true, source: "promo", mocksLocked: false, analysisLocked: false });
		expect((await env.DB.prepare("SELECT ref FROM promo_claim").first<{ ref: string }>())!.ref).toBe("poster9");
	});

	it("shows a pass ahead of the free period and ends access when the pass runs out", async () => {
		const { client, id } = await user("a2");
		await client.get("/api/access");
		await env.DB.prepare("UPDATE promo_claim SET expires_at = 1 WHERE user_id = ?").bind(id).run();
		expect((await client.get<AccessResponse>("/api/access")).body).toMatchObject({ entitled: false, source: "free", mocksLocked: true, analysisLocked: true });
		const until = Date.now() + 10 * 86_400_000;
		await env.DB.prepare("INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at) VALUES ('p1', ?, 'month', 45, 1, 1, ?)").bind(id, until).run();
		expect((await client.get<AccessResponse>("/api/access")).body).toMatchObject({ entitled: true, source: "pass", until });
	});

	it("refuses a page that shows another account", async () => {
		const { client } = await user("a3");
		expect((await client.get("/api/access?userId=someone-else")).status).toBe(409);
	});
});

describe("free tier limits", () => {
	it("lets a guest answer 10 questions a day, then stops them with 402", async () => {
		const guest = await signInGuest();
		const ids = unit("ana-u1").questionIds; // 5 questions per lesson
		expect((await guest.post("/api/attempts", lesson("ana-u1"))).status).toBe(201);
		expect((await guest.post("/api/attempts", lesson("ana-u2"))).status).toBe(201);
		const third = await guest.post("/api/attempts", lesson("ana-u3"));
		expect(third.status).toBe(402);
		expect(third.body).toMatchObject({ error: "daily_limit", limit: 10, used: 10 });
		expect((await guest.get<AccessResponse>("/api/access")).body).toMatchObject({ entitled: false, usedToday: 10, dailyLimit: 10 });
		expect(ids).toHaveLength(5);
	});

	it("locks full mock exams without full access, and unlocks them with it", async () => {
		const { client, id } = await user("m1");
		await client.get("/api/access");
		await env.DB.prepare("UPDATE promo_claim SET expires_at = 1 WHERE user_id = ?").bind(id).run();
		const mock = exam.mocks![0]!;
		const full = () => attempt("mock", mock.id, answersFor(mock1Pack.questions.map((q) => q.id)));
		const res = await client.post("/api/attempts", full());
		expect(res.status).toBe(402);
		expect(res.body).toMatchObject({ error: "locked", feature: "mock" });
		await env.DB.prepare("UPDATE promo_claim SET expires_at = ? WHERE user_id = ?").bind(Date.now() + 86_400_000, id).run();
		expect((await client.post("/api/attempts", full())).status).toBe(201);
	});

	it("does not limit anyone with full access", async () => {
		const { client } = await user("m2");
		await client.get("/api/access");
		for (const u of ["ana-u1", "ana-u2", "ana-u3"]) expect((await client.post("/api/attempts", lesson(u))).status).toBe(201);
	});
});
