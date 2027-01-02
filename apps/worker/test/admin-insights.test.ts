import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type AdminInsights, adminInsights, isTestTag, sourceOf } from "../src/admin-insights";
import { countStep } from "../src/funnel";
import worker from "../src/index";
import { ORIGIN } from "./helpers";

type WorkerEnv = Parameters<typeof worker.fetch>[1];
type IncomingRequest = Parameters<typeof worker.fetch>[0];

async function get(path: string, token: string | undefined, auth?: string) {
	const ctx = createExecutionContext();
	Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
	const res = await worker.fetch(
		new Request(`${ORIGIN}${path}`, { headers: new Headers(auth ? { authorization: auth } : {}) }) as IncomingRequest,
		{ ...(env as unknown as WorkerEnv), SETTINGS_WRITE_TOKEN: token },
		ctx,
	);
	await waitOnExecutionContext(ctx);
	return res;
}
const read = (days: number, now: number) => adminInsights(env as unknown as Parameters<typeof adminInsights>[0], days, now);
const row = (r: AdminInsights, key: string) => r.sources.find((s) => s.key === key)!;

const NOW = Date.UTC(2027, 0, 10, 5);
const DAY = 86_400_000;

async function buy(ref: string | null, at: number, opts: { plan?: string; revoked?: boolean } = {}) {
	const id = `in-${crypto.randomUUID()}`;
	await env.DB.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?1, 'x', ?2, 1, ?3, ?3)").bind(id, `${id}@example.com`, at).run();
	if (ref) await env.DB.prepare("INSERT INTO signup_source (user_id, ref, created_at) VALUES (?, ?, ?)").bind(id, ref, at).run();
	await env.DB.prepare("INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at, method, revoked_at) VALUES (?, ?, ?, 45, ?, ?, ?, 'promptpay', ?)")
		.bind(`p-${id}`, id, opts.plan ?? "month", at, at, at + 30 * DAY, opts.revoked ? at : null)
		.run();
	return id;
}

beforeEach(async () => {
	await env.DB.batch(["funnel_count", "signup_source", "pass"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
});

describe("admin insights", () => {
	it("needs the admin token", async () => {
		expect((await get("/api/admin/insights", undefined)).status).toBe(404);
		expect((await get("/api/admin/insights", "secret", "Bearer nope")).status).toBe(401);
		expect((await get("/api/admin/insights?days=7", "secret", "Bearer secret")).status).toBe(200);
	});

	it("tells our own test tags from real ones", () => {
		for (const t of ["br-test", "fbtest", "fbg-test", "fbg-test4", "fbgroup-test", "ig-test-2", "test"]) expect(isTestTag(t), t).toBe(true);
		for (const t of ["", "fb-latest", "yt-contest", "fb-testimonial", "ig-bio", "fb-new-year"]) expect(isTestTag(t), t).toBe(false);
	});

	it("reads the channel from the start of the tag", () => {
		expect(["", "ig-bio", "yt-about", "fbg-7", "fb-new-year", "tt-x", "line-menu", "poster2"].map(sourceOf)).toEqual(["none", "instagram", "youtube", "facebook", "facebook", "tiktok", "line", "other"]);
	});

	it("adds up steps and sources, and keeps tests out of them", async () => {
		await countStep(env.DB, "visit", null, NOW);
		await countStep(env.DB, "visit", "fb-new-year", NOW);
		await countStep(env.DB, "visit", "ig-bio", NOW);
		await countStep(env.DB, "visit", "br-test", NOW);
		await countStep(env.DB, "free_start", null, NOW);
		await countStep(env.DB, "free_start", "fb-new-year", NOW);
		await countStep(env.DB, "free_start", "fb-new-year", NOW);
		await countStep(env.DB, "register_start", "fb-other", NOW);
		await countStep(env.DB, "register_done", "fb-new-year", NOW);
		await countStep(env.DB, "free_start", "fbtest", NOW);
		await countStep(env.DB, "free_done", "fbtest", NOW);
		await countStep(env.DB, "register_start", "br-test", NOW);
		const buyer = await buy("fb-new-year", NOW);
		await buy(null, NOW);
		await buy("br-test", NOW);
		await buy(null, NOW, { plan: "grant" });
		await buy(null, NOW, { revoked: true });

		const r = await read(7, NOW);
		expect(r.steps).toMatchObject({ visit: 3, free_start: 3, free_done: 0, register_start: 1, register_done: 1, paid: 2 });
		expect(row(r, "none")).toEqual({ key: "none", visits: 1, freeStart: 1, registerStart: 0, registerDone: 0, paid: 1, tags: [] });
		expect(row(r, "facebook")).toMatchObject({ visits: 1, freeStart: 2, registerStart: 1, registerDone: 1, paid: 1 });
		expect(row(r, "facebook").tags.map((t) => t.ref)).toEqual(["fb-new-year", "fb-other"]);
		// Opened the site and did nothing else: still shown.
		expect(row(r, "instagram")).toMatchObject({ visits: 1, freeStart: 0, tags: [{ ref: "ig-bio", visits: 1 }] });
		expect(r.visitsSince).toBe("2027-01-10");
		expect(r.tests.taps).toBe(3);
		expect(r.tests.tags).toEqual([
			{ ref: "fbtest", freeStart: 1, freeDone: 1, registerStart: 0 },
			{ ref: "br-test", freeStart: 0, freeDone: 0, registerStart: 1 },
		]);
		expect(r.tests.payments).toEqual([{ plan: "month", amount: 45, method: "promptpay", at: NOW }]);
		expect(JSON.stringify(r)).not.toContain(buyer);
	});

	it("counts whole Bangkok days, today included", async () => {
		await countStep(env.DB, "free_start", null, NOW);
		await countStep(env.DB, "free_start", null, NOW - 6 * DAY);
		await countStep(env.DB, "free_start", null, NOW - 7 * DAY);
		await buy(null, NOW - 7 * DAY);
		expect((await read(7, NOW)).steps).toMatchObject({ free_start: 2, paid: 0 });
		expect((await read(30, NOW)).steps).toMatchObject({ free_start: 3, paid: 1 });
		const all = await read(0, NOW);
		expect(all.steps.free_start).toBe(3);
		expect(all.since).toBe("2027-01-03");
		expect(all.visitsSince).toBeNull();
	});

	it("lists the live payment tests from before the test tag as tests", async () => {
		await buy(null, Date.UTC(2026, 11, 25, 10));
		await buy(null, Date.UTC(2026, 11, 25, 18)); // 26 Dec 01:00 in Bangkok
		const r = await read(0, NOW);
		expect(r.steps.paid).toBe(1);
		expect(r.tests.payments).toHaveLength(1);
	});

	it("is empty before the first count", async () => {
		const r = await read(7, NOW);
		expect(r.since).toBeNull();
		expect(r.sources.every((s) => !s.freeStart && !s.tags.length)).toBe(true);
	});

	it("enforces ADMIN_READ_TOKEN isolation and emits audit log", async () => {
		const callScoped = async (auth: string, operator?: string) => {
			const ctx = createExecutionContext();
			Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
			const headers = new Headers({ authorization: auth });
			if (operator) headers.set("x-admin-operator", operator);
			const res = await worker.fetch(
				new Request(`${ORIGIN}/api/admin/insights?days=7`, { headers }) as IncomingRequest,
				{ ...(env as unknown as WorkerEnv), SETTINGS_WRITE_TOKEN: "legacy-tok", ADMIN_READ_TOKEN: "read-tok" } as WorkerEnv,
				ctx,
			);
			await waitOnExecutionContext(ctx);
			return res;
		};
		expect((await callScoped("Bearer legacy-tok")).status).toBe(401);
		const logs: string[] = [];
		const spy = vi.spyOn(console, "info").mockImplementation((...args) => {
			logs.push(args.map(String).join(" "));
		});
		try {
			expect((await callScoped("Bearer read-tok", "analyst@beeready.ing")).status).toBe(200);
		} finally {
			spy.mockRestore();
		}
		const audits = logs.map((l) => JSON.parse(l) as Record<string, unknown>).filter((e) => e.event === "admin_audit");
		expect(audits).toEqual([expect.objectContaining({ action: "insights.read", operator: "analyst@beeready.ing", days: 7 })]);
	});
});
