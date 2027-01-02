import { runInDurableObject } from "cloudflare:test";
import { DurableObject, env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import * as worker from "../src/index";
import { kruObjectName } from "../src/progress-do";
import { PER_USER_TABLES } from "../src/user-deletion";
import { signInGuest, userProgress } from "./helpers";

/**
 * Guards for "delete everything" and "download my data": every place that holds user data must be
 * accounted for. A new D1 table, a new table of the progress object or a new Durable Object class
 * (such as a shared ranking board) fails these tests until it is added to the deletion
 * (src/user-deletion.ts) and the export (exportForLearner in src/progress-do.ts), or listed here
 * as holding no per-user data.
 */

/** D1 tables that are not BeeReady's per-user tables, and why. */
const D1_NOT_PER_USER: Record<string, string> = {
	user: "Better Auth: deleted last by deleteUsersStatements",
	session: "Better Auth: deleted by deleteUsersStatements",
	account: "Better Auth: deleted by deleteUsersStatements",
	verification: "Better Auth: short-lived OAuth state keyed by the state value, expires within minutes",
	guest_purge: "the purge queue: a row lives only until the user's progress object is erased",
	account_deletion: "deletion receipts: a random request ID and a flag, no user ID; kept 7 days",
	tutor_answers: "the AI tutor's texts, one per question, pack version, kind and prompt version: shared by every learner, no user ID",
	pass_sale: "anonymous sales ledger (session ID, plan, amount): no user ID or personal data",
	kru_learner: "the ครูผู้ช่วย object list: a row lives only until that object is erased (also after the user is gone)",
	question_report: "copy of a learner report for the admin inbox: no user ID, 180-day retention (src/reports.ts)",
	kru_setting: "site-wide official dates and full-set times pushed by the admin (src/kru/settings.ts): no user data",
	email_verify_binding: "short-lived email verification token binding: cascades on user delete, pruned by daily cron after expiry",
	free_play: "free daily exam ranking (no sign-in): a random browser ID and the nickname typed for it, no account link",
	session_eviction: "evicted session token hashes (no user ID): pruned by daily cron after 24 hours",
	funnel_count: "anonymous daily step counts per ref tag (src/funnel.ts): no user, device or address",
	used_slip: "immutable PromptPay slip replay-prevention hashes (SHA-256 of trans_ref, no user ID or PII): survives account deletion",
	revoked_payment_intent: "Stripe PaymentIntent revocation markers (payment_intent_id + revoked_at, no user ID or PII): blocks out-of-order refunded/disputed pass grants",
	r2_purge: "queued SLIP_R2 object keys pending deletion (no user ID): drained by finishPurges() once R2 deletes succeed",
};

/** Durable Object classes the Worker exports, and how account deletion and the export cover them. */
const DURABLE_OBJECTS: Record<string, string> = {
	UserProgress: "one per user: erased by erasePending (src/user-deletion.ts), exported by exportForLearner",
	TutorGenerator: "one per AI tutor cache key, shared by every learner: stores nothing (its texts go to D1 tutor_answers)",
	WeeklyLeaderboard:
		"one per week, rows of many users: eraseDeleted takes a deleted user off the current and previous week (a settled week keeps the XP under the nickname); each week is deleted 5 weeks after it ends; the user's own league data is exported as ranking",
};

/** Tables of the UserProgress Durable Object, and where the export carries them. */
const PROGRESS_TABLES: Record<string, string> = {
	meta: "profile → profile; display_name → ranking.displayName; schema_version, user_id and the league's name versions and move claims are internal",
	rank_days: "ranking.days",
	rank_attempts: "ranking.attempts",
	rank_mocks: "ranking.mocksTaken",
	rank_outbox: "ranking.pending",
	attempts: "attempts",
	topic_stats: "stats.topics",
	days: "stats.days",
	units: "stats.units",
	reports: "reports",
	totals: "stats.xp, stats.totals, stats.streak.longest",
	revealed: "revealed",
	daily_quota: "internal free-tier daily question quota (excluded from reset, erased on account deletion)",
	daily_checks: "internal free-tier daily check question IDs (excluded from reset, erased on account deletion)",
};

/** Tables of the kru:<userId> UserProgress Durable Object, and where exportKru carries them. */
const KRU_TABLES: Record<string, string> = {
	kru_meta: "kru.profile, kru.trialStart (internal keys aside)",
	kru_marks: "kru.marks",
	kru_reading: "kru.reading",
	kru_attempts: "kru.attempts",
	kru_attempt_payload: "kru.attempts[].answers (split JSON payload for kru_attempts)",
	kru_question_blobs: "deduplicated question snapshot blobs referenced by kru_attempt_payload (no learner answers or PII; GC'd on prune/discard and wiped on account erasure)",
	kru_answers: "kru.attempts[].answers",
	// Note: kru_mistakes and kru_days may be added by kru-learning.
	kru_mistakes: "kru.mistakes (added by kru-learning)",
	kru_days: "kru.days (added by kru-learning)",
	kru_saved: "kru.saved",
};

describe("where user data lives", () => {
	it("every D1 table is deleted with the user or holds no per-user data", async () => {
		const { results } = await env.DB.prepare(
			`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name != 'd1_migrations'`,
		).all<{ name: string }>();
		const perUser = new Set(PER_USER_TABLES.map((t) => t.table));
		const unaccounted = results.map((r) => r.name).filter((t) => !perUser.has(t) && !(t in D1_NOT_PER_USER));
		expect(unaccounted, "add these tables to PER_USER_TABLES in src/user-deletion.ts (and the data export)").toEqual([]);
	});

	it("every Durable Object class is covered by account deletion and the export", () => {
		const classes = Object.entries(worker)
			.filter(([, value]) => typeof value === "function" && value.prototype instanceof DurableObject)
			.map(([name]) => name);
		expect(classes).toContain("UserProgress");
		const unaccounted = classes.filter((name) => !(name in DURABLE_OBJECTS));
		expect(
			unaccounted,
			"a new Durable Object class: delete its per-user data in deleteAccount (src/user-deletion.ts), add it to the export, then list it in DURABLE_OBJECTS",
		).toEqual([]);
	});

	it("every table of the progress object is in the data export", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		await guest.put("/api/profile", { examId: "ocsc-a-bachelor", examDate: null, startMode: "scratch", dailyGoal: 10 });
		const tables = await runInDurableObject(userProgress(id), (_instance, state) =>
			state.storage.sql
				.exec<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'`)
				.toArray()
				.map((t) => t.name),
		);
		expect(tables.length).toBeGreaterThan(0);
		const unaccounted = tables.filter((t) => !(t in PROGRESS_TABLES));
		expect(unaccounted, "add these tables to exportForLearner in src/progress-do.ts and to PROGRESS_TABLES here").toEqual([]);
	});

	it("every kru_* table of the kru:<userId> object is accounted for", async () => {
		const guest = await signInGuest();
		const id = (await guest.me()).id;
		const kruStub = userProgress(kruObjectName(id));
		await kruStub.kru("getProfile", undefined);
		const tables = await runInDurableObject(kruStub, (_instance, state) =>
			state.storage.sql
				.exec<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'kru_%'`)
				.toArray()
				.map((t) => t.name),
		);
		expect(tables).toEqual(expect.arrayContaining(["kru_meta", "kru_marks", "kru_reading", "kru_attempts", "kru_answers"]));
		const unaccounted = tables.filter((t) => !(t in KRU_TABLES));
		expect(unaccounted, "add these kru_* tables to exportAll in src/kru/store.ts and to KRU_TABLES here").toEqual([]);
	});

	it("exportKru on an uninitialized kru:<userId> object does not materialize OCSC tables", async () => {
		const id = `uninit-kru-${crypto.randomUUID()}`;
		const kruStub = userProgress(kruObjectName(id));
		expect(await kruStub.exportKru()).toBeNull();
		const tables = await runInDurableObject(kruStub, (_instance, state) =>
			state.storage.sql
				.exec<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'`)
				.toArray()
				.map((t) => t.name),
		);
		expect(tables).toEqual([]);
	});
});
