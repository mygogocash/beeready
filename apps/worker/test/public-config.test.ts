import {
	DEFAULT_PRICING,
	DEFAULT_PROMO,
	DEFAULT_SESSIONS,
	FREE_ROUND_QUESTIONS,
	KRU_CATALOG,
	type OfficialDate,
	type PublicConfigResponse,
} from "@beeready/shared";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";

import type { Env } from "../src/env";
import worker from "../src/index";
import { forgetSettings, saveSetting } from "../src/kru/settings";
import { ORIGIN } from "./helpers";

type WorkerEnv = Parameters<typeof worker.fetch>[1];
type IncomingRequest = Parameters<typeof worker.fetch>[0];

async function getPublicConfig(envOverride: WorkerEnv = env as unknown as WorkerEnv) {
	const ctx = createExecutionContext();
	Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
	const res = await worker.fetch(new Request(`${ORIGIN}/api/public-config`, { method: "GET" }) as IncomingRequest, envOverride, ctx);
	await waitOnExecutionContext(ctx);
	return { status: res.status, headers: res.headers, body: (await res.json()) as PublicConfigResponse };
}

afterEach(async () => {
	const db = (env as unknown as Env).DB;
	await db.prepare("DELETE FROM kru_setting WHERE key IN ('official-dates', 'pricing', 'promo', 'sessions')").run();
	forgetSettings();
	if (typeof caches !== "undefined" && caches && "default" in caches) {
		await caches.default.delete(new Request(`${ORIGIN}/__edge/public-config`));
	}
});

describe("GET /api/public-config", () => {
	it("returns built-in defaults with public cache header", async () => {
		const res = await getPublicConfig();
		expect(res.status).toBe(200);
		expect(res.headers.get("Cache-Control")).toBe("public, max-age=60");
		expect(res.headers.get("CDN-Cache-Control")).toBe("max-age=60");
		expect(res.body).toEqual({
			officialDates: [],
			pricing: DEFAULT_PRICING,
			trialDays: DEFAULT_PROMO.trialDays,
			maxDevices: DEFAULT_SESSIONS.maxDevices,
			passPct: KRU_CATALOG.passPct,
			freeRoundSize: FREE_ROUND_QUESTIONS,
		});
	});

	it("reflects saved admin kru_setting overrides after settings reload", async () => {
		const db = (env as unknown as Env).DB;
		const customDates: OfficialDate[] = [
			{ id: "custom-apply", type: "apply", day: "2027-02-01", until: "2027-02-10", note: "เปิดรับสมัคร", confirmed: true },
			{ id: "custom-exam", type: "exam", day: "2027-03-15", note: "วันสอบจริง", confirmed: true },
		];
		await saveSetting(db, "official-dates", customDates);
		await saveSetting(db, "pricing", { month: 59, year: 299, yearList: 590 });
		await saveSetting(db, "promo", { spots: 0, days: 45, trialDays: 14 });
		await saveSetting(db, "sessions", { maxDevices: 3 });

		const res = await getPublicConfig();
		expect(res.status).toBe(200);
		expect(res.body.officialDates).toEqual(customDates);
		expect(res.body.pricing).toEqual({ month: 59, year: 299, yearList: 590 });
		expect(res.body.trialDays).toBe(14);
		expect(res.body.maxDevices).toBe(3);
	});
});
