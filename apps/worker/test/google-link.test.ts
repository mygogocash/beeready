import type { MeResponse, ProgressSummary } from "@beeready/shared";
import { env } from "cloudflare:workers";
import { type MockInstance, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { type FakeGoogle, GOOGLE_CERTS_URL, createFakeGoogle, mockGoogleCerts, signGoogleIdToken } from "./google";
import { Client, answersFor, attempt, exam, mock1Pack, signInGuest, unit, userProgress, validProfile } from "./helpers";

let google: FakeGoogle;
let otherKey: FakeGoogle;
let certs: MockInstance<typeof fetch>;

beforeAll(async () => {
	google = await createFakeGoogle();
	otherKey = await createFakeGoogle();
});
beforeEach(() => {
	certs = mockGoogleCerts([google.publicJwk]);
});
afterEach(() => {
	vi.restoreAllMocks();
});

function googleUser(tag: string) {
	return { sub: `1000${tag}`, email: `learner-${tag}@example.com`, name: `Learner ${tag}` };
}

async function signInWithGoogle(client: Client, token: string) {
	return client.post("/api/auth/sign-in/social", { provider: "google", idToken: { token } });
}

async function userRow(id: string) {
	return env.DB.prepare("SELECT id, email, is_anonymous FROM user WHERE id = ?").bind(id).first();
}

/** What the user's Durable Object holds, read over RPC. */
function dump(userId: string) {
	return userProgress(userId).exportData();
}

/** Comparable part of a summary (drops the IDs and timestamps that differ between users). */
function progressOf(p: ProgressSummary) {
	return { xp: p.xp, totals: p.totals, units: p.units, topics: p.topics, today: p.today, streak: p.streak, recentMocks: p.recentMocks };
}

describe("guest -> Google sign-in", () => {
	it("moves the guest's progress to the new Google user, then deletes the guest", async () => {
		const guest = await signInGuest();
		const guestId = (await guest.me()).id;
		await guest.put("/api/profile", validProfile);
		await guest.record(attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds, new Set(["ana-003"]))));
		await guest.record(attempt("mock", "mock-1", answersFor(mock1Pack.questions.map((q) => q.id))));
		await guest.post("/api/reports", { questionId: "ana-003", reason: "unclear" });
		const contact = await guest.post("/api/contact", { email: "guest@example.com", topic: "account", message: "ขอย้ายความคืบหน้าไปบัญชี Google" });
		expect(contact.status).toBe(201);
		const before = await guest.progress();
		expect(before.totals.attempts).toBe(2);
		const guestDump = await dump(guestId);

		const who = googleUser("move");
		const res = await signInWithGoogle(guest, await signGoogleIdToken(google, who));
		expect(res.status, JSON.stringify(res.body)).toBe(200);
		expect(certs).toHaveBeenCalled();
		expect(certs.mock.calls.every(([input]) => String(input instanceof Request ? input.url : input) === GOOGLE_CERTS_URL)).toBe(true);

		// The new session belongs to a new, non-anonymous user.
		const newId: string = res.body.user.id;
		expect(newId).not.toBe(guestId);
		expect(res.body.user).toMatchObject({ email: who.email, name: who.name, isAnonymous: false, emailVerified: true });
		const me = await guest.get<MeResponse>("/api/me");
		expect(me.body.user).toMatchObject({ id: newId, name: who.name, isAnonymous: false });

		// Their progress is the guest's.
		const after = await guest.progress();
		expect(after.userId).toBe(newId);
		expect(progressOf(after)).toEqual(progressOf(before));
		expect(after.profile).toEqual({ ...before.profile, updatedAt: expect.any(Number) });
		const newDump = await dump(newId);
		expect(newDump.attempts).toEqual(guestDump.attempts);
		expect(newDump.reports).toEqual(guestDump.reports);

		// The anonymous user is gone from D1, with its sessions; the Google account is linked.
		expect(await userRow(guestId)).toBeNull();
		expect(await env.DB.prepare("SELECT count(*) AS n FROM session WHERE user_id = ?").bind(guestId).first("n")).toBe(0);
		expect(await userRow(newId)).toMatchObject({ email: who.email, is_anonymous: 0 });
		const account = await env.DB.prepare("SELECT user_id FROM account WHERE provider_id = 'google' AND account_id = ?")
			.bind(who.sub)
			.first("user_id");
		expect(account).toBe(newId);

		// The guest's Durable Object is erased.
		expect(await dump(guestId)).toEqual({ version: 1, profile: null, attempts: [], reports: [] });

		// The guest's contact message now points at the signed-in user.
		const owners = await env.DB.prepare("SELECT user_id FROM contact_message WHERE email = 'guest@example.com'").all<{ user_id: string }>();
		expect(owners.results.map((r) => r.user_id)).toEqual([newId]);
	});

	it("keeps the guest's progress and contact message when reassignment fails, then moves both on retry", async () => {
		const guest = await signInGuest();
		const guestId = (await guest.me()).id;
		await guest.record(attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds)));
		const guestDump = await dump(guestId);
		const email = "relink-retry@example.com";
		const contact = await guest.post("/api/contact", { email, topic: "account", message: "ขอย้ายความคืบหน้าไปบัญชี Google" });
		expect(contact.status).toBe(201);
		const contactOwner = () => env.DB.prepare("SELECT user_id FROM contact_message WHERE email = ?").bind(email).first("user_id");
		const who = googleUser("relink-retry");
		const token = await signGoogleIdToken(google, who);
		await env.DB.prepare(
			"CREATE TRIGGER reject_contact_update BEFORE UPDATE ON contact_message BEGIN SELECT RAISE(ABORT, 'test contact update failure'); END",
		).run();
		try {
			expect((await signInWithGoogle(guest, token)).status).toBe(500);
			expect((await guest.me()).id).toBe(guestId);
			expect(await userRow(guestId)).toMatchObject({ is_anonymous: 1 });
			expect(await dump(guestId)).toEqual(guestDump);
			expect(await contactOwner()).toBe(guestId);
		} finally {
			await env.DB.prepare("DROP TRIGGER reject_contact_update").run();
		}

		const retry = await signInWithGoogle(guest, await signGoogleIdToken(google, who));
		expect(retry.status).toBe(200);
		const newId: string = retry.body.user.id;
		expect(await contactOwner()).toBe(newId);
		expect((await dump(newId)).attempts).toEqual(guestDump.attempts);
		expect((await dump(guestId)).attempts).toEqual([]);
		expect(await userRow(guestId)).toBeNull();
	});

	it("merges a second guest into the existing Google user instead of overwriting", async () => {
		const who = googleUser("merge");

		// Device 1: a guest practises, then signs in with Google.
		const first = await signInGuest();
		await first.put("/api/profile", validProfile);
		await first.record(attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds, new Set(["ana-001", "ana-002"]))));
		const firstSignIn = await signInWithGoogle(first, await signGoogleIdToken(google, who));
		expect(firstSignIn.status).toBe(200);
		const googleId: string = firstSignIn.body.user.id;
		const account = await first.progress();
		expect(account.totals.attempts).toBe(1);

		// Device 2: a fresh guest practises with different settings, then signs in as the same person.
		const second = await signInGuest();
		const secondGuestId = (await second.me()).id;
		await second.put("/api/profile", { ...validProfile, examDate: null, startMode: "placement", dailyGoal: 30 });
		await second.record(attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds)));
		await second.record(attempt("placement", "placement", answersFor(exam.placement!)));
		await second.record(attempt("mock", "mock-1", answersFor(mock1Pack.questions.map((q) => q.id))));
		const guestProgress = await second.progress();
		expect(guestProgress.totals.attempts).toBe(3);

		const secondSignIn = await signInWithGoogle(second, await signGoogleIdToken(google, who));
		expect(secondSignIn.status, JSON.stringify(secondSignIn.body)).toBe(200);
		expect(secondSignIn.body.user.id).toBe(googleId);
		expect((await second.me()).id).toBe(googleId);

		// Union of both: totals and xp add up, units keep the best result.
		const merged = await second.progress();
		expect(merged.userId).toBe(googleId);
		expect(merged.xp).toBe(account.xp + guestProgress.xp);
		expect(merged.totals).toEqual({
			questions: account.totals.questions + guestProgress.totals.questions,
			correct: account.totals.correct + guestProgress.totals.correct,
			seconds: account.totals.seconds + guestProgress.totals.seconds,
			attempts: 4,
			mocks: 1,
		});
		expect(merged.units["ana-u1"]).toEqual({ unitId: "ana-u1", bestPct: 100, stars: 3, attempts: 2 });
		expect(merged.recentMocks.map((m) => m.id)).toEqual(guestProgress.recentMocks.map((m) => m.id));
		// The account's own profile wins; the guest adds what the account lacked (placement).
		expect(merged.profile).toMatchObject({
			...validProfile,
			unlocked: guestProgress.profile!.unlocked,
			placementPct: 100,
		});
		// Device 1 sees the same merged progress.
		expect(progressOf(await first.progress())).toEqual(progressOf(merged));

		// The second guest is gone and its object erased; still one Google account for this person.
		expect(await userRow(secondGuestId)).toBeNull();
		expect(await dump(secondGuestId)).toEqual({ version: 1, profile: null, attempts: [], reports: [] });
		const accounts = await env.DB.prepare("SELECT count(*) AS n FROM account WHERE provider_id = 'google' AND account_id = ?")
			.bind(who.sub)
			.first("n");
		expect(accounts).toBe(1);
	});

	it("signs a returning Google user in without a guest session", async () => {
		const who = googleUser("plain");
		const guest = await signInGuest();
		await guest.record(attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds)));
		const id = (await signInWithGoogle(guest, await signGoogleIdToken(google, who))).body.user.id;

		// Another device with no cookie at all.
		const device = new Client();
		const res = await signInWithGoogle(device, await signGoogleIdToken(google, who));
		expect(res.status).toBe(200);
		expect(res.body.user.id).toBe(id);
		expect((await device.progress()).totals.attempts).toBe(1);
	});

	const now = () => Math.floor(Date.now() / 1000);
	it.each<[string, () => Promise<string>]>([
		["a token for another client ID", () => signGoogleIdToken(google, googleUser("bad"), { payload: { aud: "someone-else.apps.googleusercontent.com" } })],
		["a token from another issuer", () => signGoogleIdToken(google, googleUser("bad"), { payload: { iss: "https://evil.example" } })],
		["an expired token", () => signGoogleIdToken(google, googleUser("bad"), { payload: { iat: now() - 7200, exp: now() - 3600 } })],
		["a token signed with another key", () => signGoogleIdToken({ ...otherKey, kid: google.kid }, googleUser("bad"))],
		["a token with an unknown key ID", () => signGoogleIdToken(otherKey, googleUser("bad"))],
		["a token that is not RS256", () => signGoogleIdToken(google, googleUser("bad"), { header: { alg: "HS256" } })],
	])("rejects %s and leaves the guest as it was", async (_label, makeToken) => {
		const guest = await signInGuest();
		const guestId = (await guest.me()).id;
		await guest.record(attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds)));

		const res = await signInWithGoogle(guest, await makeToken());
		expect(res.status).toBe(401);

		expect(await guest.me()).toMatchObject({ id: guestId, isAnonymous: true });
		expect((await guest.progress()).totals.attempts).toBe(1);
		expect(await userRow(guestId)).toMatchObject({ is_anonymous: 1 });
		expect(await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(googleUser("bad").email).first()).toBeNull();
	});
});
