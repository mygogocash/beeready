import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { KRU_CATALOG, kruSet } from "@beeready/shared";
import worker from "../src/index";
import { activeOfficialDates, forgetSettings, loadSettings, parseSetting, withSetting } from "../src/kru/settings";
import { ORIGIN } from "./helpers";

type Env = Parameters<typeof worker.fetch>[1];
type IncomingRequest = Parameters<typeof worker.fetch>[0];

async function put(token: string | undefined, authorization: string | undefined, body: unknown) {
	const ctx = createExecutionContext();
	Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
	const headers: Record<string, string> = { "content-type": "application/json", ...(authorization ? { authorization } : {}) };
	const res = await worker.fetch(new Request(`${ORIGIN}/api/admin/kru-settings`, { method: "PUT", headers, body: JSON.stringify(body) }) as IncomingRequest, { ...(env as unknown as Env), REPORTS_READ_TOKEN: token }, ctx);
	await waitOnExecutionContext(ctx);
	return res;
}

const dates = [{ id: "exam-1", type: "exam", day: "2027-03-01", note: "สอบภาค ก", confirmed: true }];

describe("exam settings from the admin", () => {
	it("checks the shape of a setting", () => {
		expect(parseSetting("official-dates", dates)).not.toBeNull();
		expect(parseSetting("official-dates", [{ ...dates[0], day: "2027-02-30" }])).toBeNull();
		expect(parseSetting("full-sets", [{ setId: "a-full-1", minutes: 150, confirmed: true }])).not.toBeNull();
		expect(parseSetting("full-sets", [{ setId: "a-full-1", minutes: 0, confirmed: true }])).toBeNull();
		expect(parseSetting("nope", [])).toBeNull();
	});

	it("takes a push only from the token holder, then serves the new dates and set time", async () => {
		expect((await put(undefined, "Bearer s", { key: "official-dates", value: dates })).status).toBe(404);
		expect((await put("s", undefined, { key: "official-dates", value: dates })).status).toBe(401);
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
});
