import { runInDurableObject } from "cloudflare:test";
import { DurableObject, env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import * as worker from "../src/index";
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
	pass_sale: "anonymous sales ledger (session ID, plan, amount): no user ID or personal data",
	kru_learner: "the ครูผู้ช่วย object list: a row lives only until that object is erased (also after the user is gone)",
	question_report: "copy of a learner report for the admin inbox: no user ID, 180-day retention (src/reports.ts)",
	kru_setting: "site-wide official dates and full-set times pushed by the admin (src/kru/settings.ts): no user data",
};

/** Durable Object classes the Worker exports, and how account deletion and the export cover them. */
const DURABLE_OBJECTS: Record<string, string> = {
	UserProgress: "one per user: erased by erasePending (src/user-deletion.ts), exported by exportForLearner",
};

/** Tables of the UserProgress Durable Object, and where the export carries them. */
const PROGRESS_TABLES: Record<string, string> = {
	meta: "profile → profile; schema_version and user_id are internal",
	attempts: "attempts",
	topic_stats: "stats.topics",
	days: "stats.days",
	units: "stats.units",
	reports: "reports",
	totals: "stats.xp, stats.totals, stats.streak.longest",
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
});
