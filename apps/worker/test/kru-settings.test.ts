import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { KRU_CATALOG, kruSet } from "@beeready/shared";
import worker from "../src/index";
import { activeLearning, activeOfficialDates, activePricing, forgetSettings, loadSettings, maxDevices, parseSetting, saveSetting, withSetting } from "../src/kru/settings";
import { promoConfig } from "../src/promo";
import { Client, ORIGIN } from "./helpers";

type Env = Parameters<typeof worker.fetch>[1];
type IncomingRequest = Parameters<typeof worker.fetch>[0];

async function put(token: string | undefined, authorization: string | undefined, body: unknown, extraEnv: Record<string, string | undefined> = {}) {
	const ctx = createExecutionContext();
	Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
	const headers: Record<string, string> = { "content-type": "application/json", ...(authorization ? { authorization } : {}) };
	const res = await worker.fetch(
		new Request(`${ORIGIN}/api/admin/kru-settings`, { method: "PUT", headers, body: JSON.stringify(body) }) as IncomingRequest,
		{ ...(env as unknown as Env), SETTINGS_WRITE_TOKEN: token, ...extraEnv },
		ctx,
	);
	await waitOnExecutionContext(ctx);
	return res;
}

const dates = [{ id: "exam-1", type: "exam", day: "2027-03-01", note: "สอบภาค ก", confirmed: true }];

describe("exam settings from the admin", () => {
	it("checks the shape of a setting", () => {
		expect(parseSetting("official-dates", dates)).not.toBeNull();
		expect(parseSetting("official-dates", [{ ...dates[0], day: "2027-02-30" }])).toBeNull();
		expect(parseSetting("official-dates", [{ ...dates[0], source: "https://example.go.th/announce" }])).not.toBeNull();
		expect(parseSetting("official-dates", [{ ...dates[0], source: "" }])).not.toBeNull();
		expect(parseSetting("official-dates", [{ ...dates[0], source: "javascript:alert(1)" }])).toBeNull();
		expect(parseSetting("official-dates", [{ ...dates[0], source: "http://example.go.th/announce" }])).toBeNull();
		expect(parseSetting("official-dates", [{ ...dates[0], source: "https://example.go.th/\nfoo" }])).toBeNull();
		expect(parseSetting("full-sets", [{ setId: "a-full-1", minutes: 150, confirmed: true }])).not.toBeNull();
		expect(parseSetting("full-sets", [{ setId: "a-full-1", minutes: 0, confirmed: true }])).toBeNull();
		expect(parseSetting("nope", [])).toBeNull();
	});

	it("takes a push only from the token holder, then serves the new dates and set time", async () => {
		expect((await put(undefined, "Bearer s", { key: "official-dates", value: dates })).status).toBe(404);
		expect((await put("s", undefined, { key: "official-dates", value: dates })).status).toBe(401);
		expect((await put("s", "Bearer r", { key: "official-dates", value: dates }, { REPORTS_READ_TOKEN: "r" })).status).toBe(401);
		expect((await put("s", "Bearer s", { key: "official-dates", value: [{ id: "x" }] })).status).toBe(400);
		expect((await put("s", "Bearer s", { key: "official-dates", value: dates })).status).toBe(200);
		expect((await put("s", "Bearer s", { key: "full-sets", value: [{ setId: "a-full-1", minutes: 150, confirmed: true }] })).status).toBe(200);

		forgetSettings();
		await loadSettings(env.DB);
		expect(activeOfficialDates()).toEqual(dates);
		const full = KRU_CATALOG.sets.find((s) => s.kind === "full")!;
		expect(kruSet(KRU_CATALOG, full.id)).toBeDefined();
		expect(withSetting(full)).toMatchObject({ minutes: 150, minutesConfirmed: true });
	});

	it("serves the pass prices set in the admin, and refuses bad ones", async () => {
		forgetSettings();
		await loadSettings(env.DB);
		expect(activePricing()).toEqual({ month: 45, year: 245, yearList: 540 });
		expect((await put("s", "Bearer s", { key: "pricing", value: { month: 59, year: 199, yearList: 500 } })).status).toBe(200);
		expect((await put("s", "Bearer s", { key: "pricing", value: { month: 0, year: 199, yearList: 500 } })).status).toBe(400);
		expect((await put("s", "Bearer s", { key: "pricing", value: { month: 59, year: 600, yearList: 500 } })).status).toBe(400);
		forgetSettings();
		await loadSettings(env.DB);
		expect(activePricing()).toEqual({ month: 59, year: 199, yearList: 500 });
	});

	it("takes the free-period numbers from the admin", async () => {
		expect((await put("s", "Bearer s", { key: "promo", value: { spots: 200, days: 30, trialDays: 14 } })).status).toBe(200);
		expect((await put("s", "Bearer s", { key: "promo", value: { spots: 200, days: 0, trialDays: 14 } })).status).toBe(400);
		forgetSettings();
		await loadSettings(env.DB);
		expect(promoConfig(env as never)).toEqual({ spots: 200, days: 30, trialDays: 14, promoId: null });
	});

	it("runs the promo whose period covers now, one at a time", async () => {
		const day = 86_400_000;
		const now = Date.now();
		const runs = [
			{ id: "dec-launch", name: "เปิดตัว", startsAt: now - day, endsAt: now + day, spots: 100, days: 60 },
			{ id: "jan-exam", name: "ก่อนสอบ", startsAt: now + day, endsAt: now + 5 * day, spots: 50, days: 30 },
		];
		expect((await put("s", "Bearer s", { key: "promo", value: { spots: 0, days: 60, trialDays: 30, promos: runs } })).status).toBe(200);
		const overlap = [runs[0], { ...runs[1], startsAt: now }];
		expect((await put("s", "Bearer s", { key: "promo", value: { spots: 0, days: 60, trialDays: 30, promos: overlap } })).status).toBe(400);
		forgetSettings();
		await loadSettings(env.DB);
		expect(promoConfig(env as never, now)).toEqual({ spots: 100, days: 60, trialDays: 30, promoId: "dec-launch" });
		expect(promoConfig(env as never, now + 2 * day)).toEqual({ spots: 50, days: 30, trialDays: 30, promoId: "jan-exam" });
		expect(promoConfig(env as never, now + 9 * day)).toMatchObject({ spots: 0, promoId: null });
		await put("s", "Bearer s", { key: "promo", value: { spots: 200, days: 30, trialDays: 14 } });
		forgetSettings();
	});

	it("validates and loads sessions and learning settings", async () => {
		expect(parseSetting("sessions", { maxDevices: 3 })).toEqual({ maxDevices: 3 });
		expect(parseSetting("sessions", { maxDevices: 0 })).toBeNull();
		expect(parseSetting("sessions", { maxDevices: 21 })).toBeNull();
		expect(parseSetting("learning", { dailyPlanSize: 15, subjectPassPct: { "a-english": 70 } })).toEqual({
			dailyPlanSize: 15,
			subjectPassPct: { "a-english": 70 },
		});
		expect(parseSetting("learning", { dailyPlanSize: 0, subjectPassPct: {} })).toBeNull();
		expect(parseSetting("learning", { dailyPlanSize: 10, subjectPassPct: { BAD_KEY: 60 } })).toBeNull();

		await saveSetting(env.DB, "sessions", { maxDevices: 4 });
		await saveSetting(env.DB, "learning", { dailyPlanSize: 12, subjectPassPct: { "a-english": 75 } });
		forgetSettings();
		await loadSettings(env.DB);
		expect(maxDevices()).toBe(4);
		expect(activeLearning()).toEqual({ dailyPlanSize: 12, subjectPassPct: { "a-english": 75 } });

		await env.DB.prepare("DELETE FROM kru_setting WHERE key IN ('sessions', 'learning')").run();
		forgetSettings();
	});

	it("handles concurrent requests on settings cache miss without cross-request I/O errors", async () => {
		forgetSettings();
		const responses = await Promise.all([
			new Client().get("/api/promo?guest=1"),
			new Client().get("/api/billing/status"),
			new Client().get("/api/promo?guest=1"),
			new Client().get("/api/billing/status"),
			new Client().get("/api/promo?guest=1"),
			new Client().get("/api/billing/status"),
		]);
		for (const res of responses) {
			expect(res.status).toBe(200);
		}
	});
});
