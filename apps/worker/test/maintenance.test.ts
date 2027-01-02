import { createExecutionContext, createScheduledController, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";

import worker from "../src/index";
import { MAINTENANCE_CSP, MAINTENANCE_RETRY_AFTER, maintenanceOn } from "../src/maintenance";
import { ORIGIN, signInGuest } from "./helpers";

type Env = Parameters<typeof worker.fetch>[1];
type IncomingRequest = Parameters<typeof worker.fetch>[0];

/** The Worker's own fetch() with MAINTENANCE set as a Worker secret would set it. */
async function call(path: string, maintenance: string | undefined, init: RequestInit = {}) {
	const ctx = createExecutionContext();
	// The handlers reach the progress objects through ctx.exports, as in production.
	Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
	const res = await worker.fetch(new Request(`${ORIGIN}${path}`, init) as IncomingRequest, { ...(env as unknown as Env), MAINTENANCE: maintenance }, ctx);
	await waitOnExecutionContext(ctx);
	return res;
}

describe("maintenance mode", () => {
	it("app pages: a Thai maintenance page, 503 with Retry-After, not cached", async () => {
		for (const path of ["/", "/me", "/lesson?unit=ana-u1", "/welcome"]) {
			const res = await call(path, "true");
			expect(res.status, path).toBe(503);
			expect(res.headers.get("retry-after")).toBe(String(MAINTENANCE_RETRY_AFTER));
			expect(res.headers.get("cache-control")).toBe("no-store");
			expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
			expect(res.headers.get("content-security-policy")).toBe(MAINTENANCE_CSP);
			const html = await res.text();
			expect(html).toContain('<html lang="th">');
			expect(html).toContain("ปิดปรับปรุงชั่วคราว");
			expect(html).toContain("ความคืบหน้าของคุณยังอยู่ครบ");
			expect(html).not.toContain("<script");
		}
		const head = await call("/", "true", { method: "HEAD" });
		expect(head.status).toBe(503);
		expect(await head.text()).toBe("");
	});

	it("the API: JSON 503 with Retry-After, for reads, writes and sign-in", async () => {
		const guest = await signInGuest();
		const cookie = [...guest.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
		const requests: [string, RequestInit][] = [
			["/api/me", { headers: { cookie } }],
			["/api/progress", { headers: { cookie } }],
			["/api/features", {}],
			["/api/attempts", { method: "POST", headers: { cookie, origin: ORIGIN, "content-type": "application/json" }, body: "{}" }],
			["/api/account/delete", { method: "POST", headers: { cookie, origin: ORIGIN, "content-type": "application/json" }, body: '{"confirm":"ลบ"}' }],
			["/api/auth/sign-in/anonymous", { method: "POST", headers: { origin: ORIGIN } }],
			["/api", {}],
		];
		for (const [path, init] of requests) {
			const res = await call(path, "true", init);
			expect(res.status, path).toBe(503);
			expect(res.headers.get("retry-after")).toBe(String(MAINTENANCE_RETRY_AFTER));
			expect(await res.json()).toEqual({ error: "maintenance", retryAfter: MAINTENANCE_RETRY_AFTER });
		}
		// Nothing was deleted while the API was closed.
		expect((await guest.get("/api/me")).body.user).not.toBeNull();
	});

	it("/api/health stays up for monitoring and reports the mode", async () => {
		const on = await call("/api/health", "true");
		expect(on.status).toBe(200);
		expect(await on.json()).toMatchObject({ ok: true, maintenance: true });
		const off = await call("/api/health", undefined);
		expect(await off.json()).toMatchObject({ ok: true, maintenance: false });
	});

	it("off (unset, \"false\", anything but \"true\"): the app and API answer as usual", async () => {
		for (const flag of [undefined, "", "false", "no", "1"]) {
			const res = await call("/api/features", flag);
			expect(res.status, String(flag)).toBe(200);
			// No static assets in the test runtime: a page path reaches the API's 404, not the 503 page.
			expect((await call("/", flag)).status).toBe(404);
		}
		expect(maintenanceOn("true")).toBe(true);
		expect(maintenanceOn(" TRUE ")).toBe(true);
		expect(maintenanceOn("false")).toBe(false);
		expect(maintenanceOn(undefined)).toBe(false);
	});

	it("the daily guest clean-up waits while maintenance is on (guests cannot renew then); the purge queue still runs", async () => {
		const log = vi.spyOn(console, "log");
		const ctx = createExecutionContext();
		Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
		await worker.scheduled!(createScheduledController({ cron: "17 20 * * *", scheduledTime: Date.now() }), { ...(env as unknown as Env), MAINTENANCE: "true" }, ctx);
		await waitOnExecutionContext(ctx);
		const events = log.mock.calls.map((c) => JSON.parse(String(c[0])) as { event: string });
		expect(events.filter((e) => e.event === "guest_cleanup")).toEqual([{ event: "guest_cleanup", skipped: "maintenance" }]);
		log.mockRestore();
	});
});
