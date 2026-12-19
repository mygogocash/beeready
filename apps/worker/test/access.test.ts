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

	it("allows duplicate retry after daily limit, rejects backdated bypass and reset bypass, and locks analysis on /api/progress", async () => {
		const guest = await signInGuest();
		const first = lesson("ana-u1");
		expect((await guest.post("/api/attempts", first)).status).toBe(201);
		// Backdating finishedAt to yesterday must still charge today's daily_quota.
		const yesterday = Date.now() - 86_400_000;
		const backdated = attempt("lesson", "ana-u2", answersFor(unit("ana-u2").questionIds), {
			startedAt: yesterday - 60_000,
			finishedAt: yesterday,
		});
		expect((await guest.post("/api/attempts", backdated)).status).toBe(201);
		// Now at 10/10 today: a new lesson fails 402.
		expect((await guest.post("/api/attempts", lesson("ana-u3"))).status).toBe(402);
		// Duplicate retry of an already-saved attempt still returns 200 (never 402).
		const retry = await guest.post("/api/attempts", first);
		expect(retry.status).toBe(200);
		expect(retry.body.duplicate).toBe(true);
		// Reusing an existing attempt ID with a different kind/setId returns 409.
		const conflict = await guest.post("/api/attempts", { ...lesson("ana-u2"), id: first.id });
		expect(conflict.status).toBe(409);
		expect(conflict.body).toEqual({ error: "attempt_conflict" });
		// Resetting progress must not reset today's daily_quota.
		expect((await guest.post("/api/progress/reset")).status).toBe(200);
		expect((await guest.post("/api/attempts", lesson("ana-u1"))).status).toBe(402);
		// Analysis fields are cleared on /api/progress when analysisLocked is true.
		const prog = await guest.progress();
		expect(prog.topics).toEqual([]);
		expect(prog.readiness).toBeNull();
		expect(prog.recentMocks).toEqual([]);
	});

	it("limits distinct GET /api/check questions without double-charging attempts or re-checks", async () => {
		const guest = await signInGuest();
		const pool = (exam.subjects ?? []).flatMap((s) => s.units.flatMap((u) => u.questionIds)).slice(0, 11);
		// Checking 10 distinct questions works; re-checking the first does not consume an 11th slot.
		for (let i = 0; i < 10; i++) {
			expect((await guest.get(`/api/check?q=${pool[i]}&c=0`)).status).toBe(200);
		}
		expect((await guest.get(`/api/check?q=${pool[0]}&c=1`)).status).toBe(200);
		// The 11th distinct question is blocked with 402.
		expect((await guest.get(`/api/check?q=${pool[10]}&c=0`)).status).toBe(402);
		// Attempt submit still has its own quota (not double-charged by /api/check).
		expect((await guest.post("/api/attempts", lesson("ana-u1"))).status).toBe(201);
	});

	it("rebuilds duplicate mock review from stored answers (does not leak key for altered choices)", async () => {
		const { client, id } = await user("m_dup");
		await client.get("/api/access");
		const mock = exam.mocks![0]!;
		const ids = mock1Pack.questions.map((q) => q.id);
		const first = attempt("mock", mock.id, answersFor(ids));
		const res1 = await client.post("/api/attempts", first);
		expect(res1.status).toBe(201);
		// Lock access afterwards: duplicate retry must still succeed from stored answers.
		await env.DB.prepare("UPDATE promo_claim SET expires_at = 1 WHERE user_id = ?").bind(id).run();
		const wrongAnswers = answersFor(ids, new Set(ids));
		const res2 = await client.post("/api/attempts", { ...first, answers: wrongAnswers });
		expect(res2.status).toBe(200);
		expect(res2.body.duplicate).toBe(true);
		expect(res2.body.storedAnswers).toBeUndefined();
		// Review reflects the ORIGINAL stored attempt (all correct), not the altered retry choices.
		expect(res2.body.review.every((r: { correct: boolean }) => r.correct)).toBe(true);
	});
});
