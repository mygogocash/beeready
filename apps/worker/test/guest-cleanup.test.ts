import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GUEST_INACTIVE_DAYS, cleanupGuests, isDryRun } from "../src/guest-cleanup";
import type { UserProgress } from "../src/progress-do";
import { type FakeGoogle, createFakeGoogle, mockGoogleCerts, signGoogleIdToken } from "./google";
import { type Client, answersFor, attempt, signInGuest, unit, userProgress, validProfile } from "./helpers";

const DAY = 86_400_000;
const ns = exports.UserProgress as unknown as DurableObjectNamespace<UserProgress>;

let google: FakeGoogle;
beforeAll(async () => {
	google = await createFakeGoogle();
});
beforeEach(async () => {
	mockGoogleCerts([google.publicJwk]);
	// D1 is shared by the tests in this file: start each one with no users.
	await env.DB.batch(["guest_purge", "session", "account", "user"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
});
afterEach(() => {
	vi.restoreAllMocks();
});

interface Guest {
	client: Client;
	id: string;
}

/** A guest with a profile and one lesson, so their Durable Object holds data. */
async function guestWithProgress(): Promise<Guest> {
	const client = await signInGuest();
	const id = (await client.me()).id;
	await client.put("/api/profile", validProfile);
	await client.record(attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds)));
	return { client, id };
}

/**
 * Makes `userId` look last active `days` ago: the user row and every session, as Better Auth leaves
 * them (a session's expiry is a year after its last renewal). The client also forgets its 5-minute
 * session cookie cache, which a person away for that long would no longer have.
 */
async function lastActive(userId: string, days: number, client?: Client) {
	const at = Date.now() - days * DAY;
	await env.DB.batch([
		env.DB.prepare("UPDATE user SET created_at = ?, updated_at = ? WHERE id = ?").bind(at, at, userId),
		env.DB.prepare("UPDATE session SET created_at = ?, updated_at = ?, expires_at = ? WHERE user_id = ?").bind(at, at, at + 365 * DAY, userId),
	]);
	client?.cookies.delete("better-auth.session_data");
}

async function userRow(id: string) {
	return env.DB.prepare("SELECT id, is_anonymous FROM user WHERE id = ?").bind(id).first();
}

async function sessionCount(id: string) {
	return (await env.DB.prepare("SELECT count(*) AS n FROM session WHERE user_id = ?").bind(id).first<{ n: number }>())!.n;
}

async function queued() {
	return (await env.DB.prepare("SELECT count(*) AS n FROM guest_purge").first<{ n: number }>())!.n;
}

/** True when the user's Durable Object holds no profile and no attempts. */
async function progressErased(id: string) {
	const dump = await userProgress(id).exportData();
	return dump.profile === null && dump.attempts.length === 0 && dump.reports.length === 0;
}

async function linkGoogle(client: Client, tag: string): Promise<string> {
	const token = await signGoogleIdToken(google, { sub: `2000${tag}`, email: `cleanup-${tag}@example.com`, name: `Cleanup ${tag}` });
	const res = await client.post("/api/auth/sign-in/social", { provider: "google", idToken: { token } });
	expect(res.status, JSON.stringify(res.body)).toBe(200);
	return res.body.user.id as string;
}

const run = (opts: Partial<Parameters<typeof cleanupGuests>[2]> = {}) => cleanupGuests(env.DB, ns, { dryRun: false, ...opts });

describe("guest clean-up (90 days without activity)", () => {
	it("deletes an inactive guest: the user, their sessions and their progress object", async () => {
		const old = await guestWithProgress();
		await lastActive(old.id, GUEST_INACTIVE_DAYS + 1, old.client);

		const result = await run();
		expect(result).toEqual({ dryRun: false, candidates: 1, deleted: 1, erased: 1, eraseFailed: 0, skipped: 0, batches: 1, more: false });
		expect(await userRow(old.id)).toBeNull();
		expect(await sessionCount(old.id)).toBe(0);
		expect(await queued()).toBe(0);
		expect(await progressErased(old.id)).toBe(true);

		// Their browser is signed out and can start again as a new guest.
		expect((await old.client.get("/api/me")).body.user).toBeNull();
		expect((await old.client.get("/api/progress")).status).toBe(401);
	});

	it("keeps guests who used the app in the last 90 days", async () => {
		const recent = await guestWithProgress();
		await lastActive(recent.id, GUEST_INACTIVE_DAYS - 1, recent.client);
		// Signed up long ago, but a session was renewed 10 days ago (a second device).
		const returning = await guestWithProgress();
		await lastActive(returning.id, 400, returning.client);
		await env.DB.prepare(
			"INSERT INTO session (id, token, user_id, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
		)
			.bind(crypto.randomUUID(), crypto.randomUUID(), returning.id, Date.now() + 355 * DAY, Date.now() - 400 * DAY, Date.now() - 10 * DAY)
			.run();
		// Active today, no backdating.
		const today = await guestWithProgress();

		const result = await run();
		expect(result).toMatchObject({ candidates: 0, deleted: 0, erased: 0 });
		for (const g of [recent, returning, today]) {
			expect(await userRow(g.id)).not.toBeNull();
			expect(await progressErased(g.id)).toBe(false);
		}
	});

	it("never touches users signed in with Google, however old", async () => {
		const guest = await guestWithProgress();
		const googleId = await linkGoogle(guest.client, "old");
		await lastActive(googleId, 300, guest.client);
		// Defense in depth: a guest-flagged user that somehow has an account row, and one whose email
		// is not a guest address, are not treated as guests either.
		const flagged = await guestWithProgress();
		await env.DB.prepare(
			"INSERT INTO account (id, account_id, provider_id, user_id, created_at, updated_at) VALUES (?, ?, 'line', ?, ?, ?)",
		)
			.bind(crypto.randomUUID(), "U123", flagged.id, Date.now(), Date.now())
			.run();
		await lastActive(flagged.id, 400, flagged.client);
		const odd = await guestWithProgress();
		await env.DB.prepare("UPDATE user SET email = 'person@example.com' WHERE id = ?").bind(odd.id).run();
		await lastActive(odd.id, 400, odd.client);

		const result = await run();
		expect(result).toMatchObject({ candidates: 0, deleted: 0, erased: 0 });
		expect(await userRow(googleId)).toMatchObject({ is_anonymous: 0 });
		expect(await sessionCount(googleId)).toBeGreaterThan(0);
		expect(await progressErased(googleId)).toBe(false);
		expect((await guest.client.progress()).userId).toBe(googleId);
		for (const id of [flagged.id, odd.id]) {
			expect(await userRow(id)).not.toBeNull();
			expect(await progressErased(id)).toBe(false);
		}
	});

	it("dry run: counts the inactive guests and changes nothing", async () => {
		const a = await guestWithProgress();
		const b = await guestWithProgress();
		await lastActive(a.id, 120, a.client);
		await lastActive(b.id, 95, b.client);

		const result = await run({ dryRun: true });
		expect(result).toEqual({ dryRun: true, candidates: 2, deleted: 0, erased: 0, eraseFailed: 0, skipped: 0, batches: 0, more: false });
		expect(await queued()).toBe(0);
		for (const g of [a, b]) {
			expect(await userRow(g.id)).not.toBeNull();
			expect(await sessionCount(g.id)).toBe(1);
			expect(await progressErased(g.id)).toBe(false);
		}
	});

	it("works in batches, stops at the run limit, and finishes on the next run without repeating", async () => {
		const guests: Guest[] = [];
		for (let i = 0; i < 5; i++) {
			const g = await guestWithProgress();
			await lastActive(g.id, 100 + i, g.client);
			guests.push(g);
		}

		const first = await run({ batchSize: 2, maxBatches: 2 });
		expect(first).toMatchObject({ candidates: 5, deleted: 4, erased: 4, batches: 2, more: true });
		// Oldest first.
		expect(await userRow(guests[0]!.id)).not.toBeNull();
		for (const g of guests.slice(1)) expect(await userRow(g.id)).toBeNull();

		const second = await run({ batchSize: 2, maxBatches: 2 });
		expect(second).toMatchObject({ candidates: 1, deleted: 1, erased: 1, batches: 1, more: false });
		const third = await run({ batchSize: 2, maxBatches: 2 });
		expect(third).toEqual({ dryRun: false, candidates: 0, deleted: 0, erased: 0, eraseFailed: 0, skipped: 0, batches: 0, more: false });
		for (const g of guests) expect(await progressErased(g.id)).toBe(true);
		expect(await queued()).toBe(0);
	});

	it("a guest who signs in with Google partway through a run keeps their progress", async () => {
		// Three inactive guests, deleted one per batch, oldest first.
		const first = await guestWithProgress();
		const second = await guestWithProgress();
		const linker = await guestWithProgress();
		await lastActive(first.id, 300, first.client);
		await lastActive(second.id, 200, second.client);
		await lastActive(linker.id, 100, linker.client);
		const linkerAttempts = (await userProgress(linker.id).exportData()).attempts;

		let googleId = "";
		const result = await run({
			batchSize: 1,
			afterBatch: async (batch) => {
				// After the first deletion, while the other two are still candidates, the newest one
				// comes back and signs in with Google.
				if (batch === 1) googleId = await linkGoogle(linker.client, "midrun");
			},
		});

		expect(result).toMatchObject({ candidates: 3, deleted: 2, erased: 2, eraseFailed: 0, skipped: 0 });
		expect(await userRow(first.id)).toBeNull();
		expect(await userRow(second.id)).toBeNull();
		// The guest row was removed by the sign-in (Better Auth), not by the clean-up; their progress
		// now belongs to the Google user, whom the clean-up did not touch.
		expect(await userRow(linker.id)).toBeNull();
		expect(await userRow(googleId)).toMatchObject({ is_anonymous: 0 });
		expect((await userProgress(googleId).exportData()).attempts).toEqual(linkerAttempts);
		const summary = await linker.client.progress();
		expect(summary).toMatchObject({ userId: googleId, totals: { attempts: 1 } });
		expect(summary.profile).not.toBeNull();

		// Nothing is left to do on the next run.
		expect(await run()).toMatchObject({ candidates: 0, deleted: 0, erased: 0 });
	});

	it("a guest whose session is used partway through a run is kept", async () => {
		const first = await guestWithProgress();
		const back = await guestWithProgress();
		await lastActive(first.id, 300, first.client);
		await lastActive(back.id, 100, back.client);

		const result = await run({
			batchSize: 1,
			afterBatch: async (batch) => {
				// Opens the app: getSession renews the year-old-expiry session.
				if (batch === 1) expect((await back.client.progress()).totals.attempts).toBe(1);
			},
		});
		expect(result).toMatchObject({ candidates: 2, deleted: 1, erased: 1 });
		expect(await userRow(back.id)).not.toBeNull();
		expect(await progressErased(back.id)).toBe(false);
	});

	it("erases what an interrupted run left behind, and retries failed erases on the next run", async () => {
		// Interrupted run: user deleted from D1, object not erased yet.
		const left = await guestWithProgress();
		await env.DB.batch([
			env.DB.prepare("INSERT INTO guest_purge (user_id, queued_at) VALUES (?, ?)").bind(left.id, Date.now() - DAY),
			env.DB.prepare("DELETE FROM user WHERE id = ?").bind(left.id),
		]);
		// A queue row whose user still exists is dropped without erasing anything.
		const live = await guestWithProgress();
		await env.DB.prepare("INSERT INTO guest_purge (user_id, queued_at) VALUES (?, ?)").bind(live.id, Date.now()).run();
		// An erase that fails this time.
		const flaky = await guestWithProgress();
		await lastActive(flaky.id, 100, flaky.client);
		const failing: DurableObjectNamespace<UserProgress> = {
			...ns,
			getByName: (name: string) =>
				name === flaky.id ? ({ eraseDeleted: () => Promise.reject(new Error("unavailable")) } as never) : ns.getByName(name),
		} as never;

		const result = await cleanupGuests(env.DB, failing, { dryRun: false });
		expect(result).toMatchObject({ candidates: 1, deleted: 1, erased: 1, eraseFailed: 1, skipped: 1 });
		expect(await progressErased(left.id)).toBe(true);
		expect(await progressErased(live.id)).toBe(false);
		expect(await userRow(live.id)).not.toBeNull();
		expect(await userRow(flaky.id)).toBeNull();
		expect(await queued()).toBe(1);

		const retry = await run();
		expect(retry).toMatchObject({ candidates: 0, deleted: 0, erased: 1, eraseFailed: 0 });
		expect(await progressErased(flaky.id)).toBe(true);
		expect(await queued()).toBe(0);
	});

	it("the Cron Trigger runs the clean-up and logs counts only", async () => {
		const old = await guestWithProgress();
		await lastActive(old.id, 100, old.client);
		const email = (await env.DB.prepare("SELECT email FROM user WHERE id = ?").bind(old.id).first<{ email: string }>())!.email;
		const log = vi.spyOn(console, "log");

		// The Worker's own scheduled() handler, through the same loopback the HTTP tests use.
		const worker = exports.default as unknown as { scheduled(o: { cron: string; scheduledTime: number }): Promise<unknown> };
		await worker.scheduled({ cron: "17 20 * * *", scheduledTime: Date.now() });
		expect(await userRow(old.id)).toBeNull();
		expect(await progressErased(old.id)).toBe(true);

		const lines = log.mock.calls.map((c) => String(c[0]));
		const entry = lines.map((l) => JSON.parse(l)).find((l) => l.event === "guest_cleanup");
		expect(entry).toEqual({
			event: "guest_cleanup",
			inactiveDays: 90,
			dryRun: false,
			candidates: 1,
			deleted: 1,
			erased: 1,
			eraseFailed: 0,
			skipped: 0,
			batches: 1,
			more: false,
		});
		for (const l of lines) {
			expect(l).not.toContain(old.id);
			expect(l).not.toContain(email);
		}
	});

	it("deletes only when the dry-run flag is exactly \"false\"", () => {
		expect(isDryRun("false")).toBe(false);
		expect(isDryRun(" FALSE ")).toBe(false);
		expect(isDryRun("true")).toBe(true);
		expect(isDryRun("")).toBe(true);
		expect(isDryRun(undefined)).toBe(true);
		expect(isDryRun("no")).toBe(true);
	});

	it("daily cron prunes stale question_report, verification, email_verify_binding, and session_eviction rows", async () => {
		const now = Date.now();
		const activeUser = await guestWithProgress();
		await env.DB.batch([
			env.DB.prepare("INSERT INTO question_report (id, question_id, reason, note, created_at) VALUES (?, 'ana-001', 'typo', null, ?)").bind("qr-old", now - 181 * DAY),
			env.DB.prepare("INSERT INTO question_report (id, question_id, reason, note, created_at) VALUES (?, 'ana-001', 'typo', null, ?)").bind("qr-new", now - DAY),
			env.DB.prepare("INSERT INTO verification (id, identifier, value, expires_at, created_at, updated_at) VALUES (?, 'id1', 'v1', ?, ?, ?)").bind("ver-old", now - 1000, now - DAY, now - DAY),
			env.DB.prepare("INSERT INTO verification (id, identifier, value, expires_at, created_at, updated_at) VALUES (?, 'id2', 'v2', ?, ?, ?)").bind("ver-new", now + DAY, now, now),
			env.DB.prepare("INSERT INTO email_verify_binding (token_hash, user_id, expires_at) VALUES (?, ?, ?)").bind("evb-old", activeUser.id, now - 1000),
			env.DB.prepare("INSERT INTO email_verify_binding (token_hash, user_id, expires_at) VALUES (?, ?, ?)").bind("evb-new", activeUser.id, now + DAY),
			env.DB.prepare("INSERT INTO session_eviction (token_hash, evicted_at) VALUES (?, ?)").bind("se-old", now - DAY - 1000),
			env.DB.prepare("INSERT INTO session_eviction (token_hash, evicted_at) VALUES (?, ?)").bind("se-new", now - 1000),
		]);
		const worker = exports.default as unknown as { scheduled(o: { cron: string; scheduledTime: number }): Promise<unknown> };
		await worker.scheduled({ cron: "17 20 * * *", scheduledTime: now });

		expect((await env.DB.prepare("SELECT id FROM question_report WHERE id IN ('qr-old', 'qr-new')").all<{ id: string }>()).results.map((r) => r.id)).toEqual(["qr-new"]);
		expect((await env.DB.prepare("SELECT id FROM verification WHERE id IN ('ver-old', 'ver-new')").all<{ id: string }>()).results.map((r) => r.id)).toEqual(["ver-new"]);
		expect((await env.DB.prepare("SELECT token_hash FROM email_verify_binding WHERE token_hash IN ('evb-old', 'evb-new')").all<{ token_hash: string }>()).results.map((r) => r.token_hash)).toEqual(["evb-new"]);
		expect((await env.DB.prepare("SELECT token_hash FROM session_eviction WHERE token_hash IN ('se-old', 'se-new')").all<{ token_hash: string }>()).results.map((r) => r.token_hash)).toEqual(["se-new"]);
	});
});
