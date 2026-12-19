import type { AnalyticsIdResponse } from "@beeready/shared";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { analyticsId, posthogConfig } from "../src/analytics";
import { type FakeGoogle, createFakeGoogle, mockGoogleCerts, signGoogleIdToken } from "./google";
import { Client, answersFor, attempt, signInGuest, unit, userProgress, validProfile } from "./helpers";

let google: FakeGoogle;

beforeAll(async () => {
	google = await createFakeGoogle();
});
beforeEach(() => {
	mockGoogleCerts([google.publicJwk]);
});
afterEach(() => {
	vi.restoreAllMocks();
});

async function idOf(client: Client): Promise<string> {
	const res = await client.get<AnalyticsIdResponse>("/api/analytics/id");
	expect(res.status, JSON.stringify(res.body)).toBe(200);
	expect(res.headers.get("cache-control")).toBe("private, no-store");
	expect(Object.keys(res.body).sort()).toEqual(["id", "userId"]);
	expect(res.body.userId).toBe((await client.me()).id);
	return res.body.id;
}

async function signInWithGoogle(client: Client, tag: string) {
	const who = { sub: `2000${tag}`, email: `analytics-${tag}@example.com`, name: `Analytics ${tag}` };
	const res = await client.post("/api/auth/sign-in/social", { provider: "google", idToken: { token: await signGoogleIdToken(google, who) } });
	expect(res.status, JSON.stringify(res.body)).toBe(200);
	return { who, userId: res.body.user.id as string };
}

describe("GET /api/analytics/id", () => {
	it("needs a session", async () => {
		const res = await new Client().get("/api/analytics/id");
		expect(res.status).toBe(401);
	});

	it("is a stable pseudonymous ID: 128-bit hex, not the user ID, the same on every call", async () => {
		const guest = await signInGuest();
		const me = await guest.me();
		const id = await idOf(guest);
		expect(id).toMatch(/^[0-9a-f]{32}$/);
		expect(id).not.toContain(me.id);
		expect(me.id).not.toContain(id);
		expect(await idOf(guest)).toBe(id);
		// It is the HMAC of the seed (the user ID) with the auth secret, so the server can recompute it.
		expect(id).toBe(await analyticsId(env.BETTER_AUTH_SECRET, me.id));
		expect(await analyticsId("another-secret", me.id)).not.toBe(id);
	});

	it("differs between learners", async () => {
		const a = await signInGuest();
		const b = await signInGuest();
		expect(await idOf(a)).not.toBe(await idOf(b));
	});

	it("stays the same when a guest signs in with Google (their progress and their seed move)", async () => {
		const guest = await signInGuest();
		const guestId = (await guest.me()).id;
		await guest.put("/api/profile", validProfile);
		await guest.record(attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds)));
		const before = await idOf(guest);

		const { userId } = await signInWithGoogle(guest, "link");
		expect(userId).not.toBe(guestId);
		expect((await guest.me()).isAnonymous).toBe(false);
		expect(await idOf(guest)).toBe(before);
		// The seed moved with the progress; the guest's object is erased.
		expect((await userProgress(userId).exportData()).analyticsSeed).toBe(guestId);
		expect((await userProgress(guestId).exportData()).analyticsSeed).toBeUndefined();
	});

	it("an account that already has an ID keeps it when another guest signs in to it", async () => {
		const first = await signInGuest();
		const firstId = await idOf(first);
		await signInWithGoogle(first, "keep");
		expect(await idOf(first)).toBe(firstId);

		// Another device: a guest who also accepted analytics, then signs in as the same person.
		const second = await signInGuest();
		const secondGuestId = await idOf(second);
		expect(secondGuestId).not.toBe(firstId);
		await signInWithGoogle(second, "keep");
		expect(await idOf(second)).toBe(firstId);
	});

	it("a guest's seed moves even if they never asked for an ID, so an ID handed out while they sign in stays valid", async () => {
		const guest = await signInGuest();
		const guestId = (await guest.me()).id;
		const { userId } = await signInWithGoogle(guest, "late");
		expect(userId).not.toBe(guestId);
		expect(await idOf(guest)).toBe(await analyticsId(env.BETTER_AUTH_SECRET, guestId));
	});

	it("a new Google account without a guest before it gets an ID from its own user ID", async () => {
		const client = new Client();
		const { userId } = await signInWithGoogle(client, "direct");
		expect((await userProgress(userId).exportData()).analyticsSeed).toBeUndefined();
		expect(await idOf(client)).toBe(await analyticsId(env.BETTER_AUTH_SECRET, userId));
	});

	it("a move fixes the seed and takes the snapshot in one call, keeping a seed already there", async () => {
		const guest = await signInGuest();
		const guestId = (await guest.me()).id;
		expect((await userProgress(guestId).exportData(guestId)).analyticsSeed).toBe(guestId);
		expect((await userProgress(guestId).exportData("someone-else")).analyticsSeed).toBe(guestId);
		expect(await idOf(guest)).toBe(await analyticsId(env.BETTER_AUTH_SECRET, guestId));
	});

	it("is not in the progress dump until it was asked for (older dumps import unchanged)", async () => {
		const guest = await signInGuest();
		const guestId = (await guest.me()).id;
		expect(await userProgress(guestId).exportData()).toEqual({
			version: 1,
			profile: null,
			attempts: [],
			reports: [],
			revealed: [],
			ranking: { days: [], displayName: null, mocks: [], receipts: [], userId: guestId },
		});
		await idOf(guest);
		expect((await userProgress(guestId).exportData()).analyticsSeed).toBe(guestId);
	});

	it("erasing progress also erases the seed; a guest gets the same ID back, derived from their own user ID", async () => {
		const guest = await signInGuest();
		const id = await idOf(guest);
		const reset = await guest.post("/api/progress/reset", {});
		expect(reset.status).toBe(200);
		expect(await idOf(guest)).toBe(id);
	});

	it("refuses analyticsSeed() while a guest object is moving, and returns 401 session_moved", async () => {
		const guest = await signInGuest();
		const guestId = (await guest.me()).id;
		const move = await userProgress(guestId).exportForMove("dest-a", guestId);
		expect("error" in move).toBe(false);
		expect(await userProgress(guestId).analyticsSeed(guestId)).toEqual({ error: "moved" });
		const res = await guest.get("/api/analytics/id");
		expect(res.status).toBe(401);
		expect(res.body).toEqual({ error: "session_moved" });
	});

	it("does not copy a guest's analytics seed into a second destination account", async () => {
		const guest = await signInGuest();
		const guestId = (await guest.me()).id;
		const move = await userProgress(guestId).exportForMove("dest-a", guestId);
		if ("error" in move) throw new Error("expected move dump");
		await userProgress("dest-b").importData(move.dump, Date.now(), "dest-b");
		expect((await userProgress("dest-b").exportData()).analyticsSeed).toBeUndefined();
		await userProgress("dest-a").importData(move.dump, Date.now(), "dest-a");
		expect((await userProgress("dest-a").exportData()).analyticsSeed).toBe(guestId);
	});
});

describe("posthogConfig", () => {
	const key = "phc_abcdefghijklmnop0123456789";

	it("is off without a valid project key (local and CI)", () => {
		expect(posthogConfig({})).toBeNull();
		expect(posthogConfig({ POSTHOG_KEY: "", POSTHOG_HOST: "https://us.i.posthog.com" })).toBeNull();
		expect(posthogConfig({ POSTHOG_KEY: "phx_personalApiKeyMustNeverBeHere0123" })).toBeNull();
		expect(posthogConfig({ POSTHOG_KEY: "phc_short" })).toBeNull();
		expect(posthogConfig({ POSTHOG_KEY: `${key}"<script>` })).toBeNull();
	});

	it("takes the key and the host's origin; the host defaults to PostHog US", () => {
		expect(posthogConfig({ POSTHOG_KEY: key })).toEqual({ key, host: "https://us.i.posthog.com" });
		expect(posthogConfig({ POSTHOG_KEY: ` ${key} `, POSTHOG_HOST: "https://eu.i.posthog.com/" })).toEqual({
			key,
			host: "https://eu.i.posthog.com",
		});
	});

	it("needs HTTPS, except for a local host", () => {
		expect(posthogConfig({ POSTHOG_KEY: key, POSTHOG_HOST: "http://eu.i.posthog.com" })).toBeNull();
		expect(posthogConfig({ POSTHOG_KEY: key, POSTHOG_HOST: "not a url" })).toBeNull();
		expect(posthogConfig({ POSTHOG_KEY: key, POSTHOG_HOST: "http://localhost:8010" })).toEqual({ key, host: "http://localhost:8010" });
	});
});
