import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import worker from "../src/index";
import { SECURITY_HEADERS, withSecurityHeaders } from "../src/security-headers";
import { ORIGIN } from "./helpers";

type Env = Parameters<typeof worker.fetch>[1];
type IncomingRequest = Parameters<typeof worker.fetch>[0];

async function call(path: string, extra: Partial<Env> = {}) {
	const ctx = createExecutionContext();
	Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
	const res = await worker.fetch(new Request(`${ORIGIN}${path}`) as IncomingRequest, { ...(env as unknown as Env), ...extra }, ctx);
	await waitOnExecutionContext(ctx);
	return res;
}

function expectHeaders(res: Response, label: string) {
	for (const [name, value] of Object.entries(SECURITY_HEADERS)) expect(res.headers.get(name), `${label}: ${name}`).toBe(value);
}

describe("security headers", () => {
	it("on API answers, errors and 404s", async () => {
		expectHeaders(await call("/api/health"), "health");
		expectHeaders(await call("/api/me"), "me");
		expectHeaders(await call("/api/no-such-route"), "404");
	});

	it("on the maintenance page and API 503", async () => {
		expectHeaders(await call("/", { MAINTENANCE: "true" }), "page");
		expectHeaders(await call("/api/me", { MAINTENANCE: "true" }), "api");
	});

	it("on app pages served from the static assets (immutable headers)", async () => {
		const assets = { fetch: async () => fetch(new Request("data:text/html,<p>hi</p>")) } as unknown as Fetcher;
		const res = await call("/welcome", { ASSETS: assets });
		expectHeaders(res, "asset page");
		expect(await res.text()).toBe("<p>hi</p>");
	});

	it("keeps a header a route set itself", () => {
		const res = withSecurityHeaders(new Response("x", { headers: { "Referrer-Policy": "no-referrer" } }));
		expect(res.headers.get("referrer-policy")).toBe("no-referrer");
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
	});
});
