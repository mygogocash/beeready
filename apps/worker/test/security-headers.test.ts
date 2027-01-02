import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import worker from "../src/index";
import { MAINTENANCE_CSP } from "../src/maintenance";
import { API_JSON_CSP, HTML_CSP_REPORT_ONLY, SECURITY_HEADERS, withSecurityHeaders } from "../src/security-headers";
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

function expectHeaders(res: Response, label: string, csp = SECURITY_HEADERS["Content-Security-Policy"]) {
	for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
		const expected = name === "Content-Security-Policy" ? csp : value;
		expect(res.headers.get(name), `${label}: ${name}`).toBe(expected);
	}
}

describe("security headers", () => {
	it("on API JSON answers, errors and 404s uses strict default-src 'none' CSP", async () => {
		for (const [path, label] of [
			["/api/health", "health"],
			["/api/me", "me"],
			["/api/no-such-route", "404"],
		] as const) {
			const res = await call(path);
			expectHeaders(res, label, API_JSON_CSP);
			expect(res.headers.get("content-security-policy-report-only"), `${label}: no report-only CSP`).toBeNull();
		}
		expect(SECURITY_HEADERS["Permissions-Policy"]).not.toContain("interest-cohort");
	});

	it("on the maintenance page and API 503", async () => {
		const page = await call("/", { MAINTENANCE: "true" });
		expectHeaders(page, "page", MAINTENANCE_CSP);
		expect(page.headers.get("content-security-policy-report-only")).toBeNull();
		const api = await call("/api/me", { MAINTENANCE: "true" });
		expectHeaders(api, "api", API_JSON_CSP);
		expect(api.headers.get("content-security-policy-report-only")).toBeNull();
	});

	it("on app pages served from the static assets (immutable headers) and sets staged report-only CSP without Google Fonts", async () => {
		const assets = { fetch: async () => fetch(new Request("data:text/html,<p>hi</p>")) } as unknown as Fetcher;
		const res = await call("/welcome", { ASSETS: assets });
		expectHeaders(res, "asset page");
		expect(res.headers.get("content-security-policy")).toBe("frame-ancestors 'none'; object-src 'none'; base-uri 'self'");
		const reportOnly = res.headers.get("content-security-policy-report-only");
		expect(reportOnly).toBe(HTML_CSP_REPORT_ONLY);
		expect(reportOnly).toContain("default-src 'self'");
		expect(reportOnly).toContain("font-src 'self' data:");
		expect(reportOnly).toContain("object-src 'none'");
		expect(reportOnly).toContain("base-uri 'self'");
		expect(reportOnly).not.toContain("frame-ancestors");
		expect(reportOnly).not.toContain("upgrade-insecure-requests");
		expect(reportOnly).toContain("https://js.stripe.com");
		expect(reportOnly).toContain("https://static.cloudflareinsights.com");
		expect(reportOnly).toContain("https://static.line-scdn.net");
		expect(reportOnly).toContain("https://www.google.com");
		expect(reportOnly).toContain("https://us.i.posthog.com");
		expect(reportOnly).toContain("https://appleid.apple.com");
		expect(reportOnly).not.toContain("fonts.googleapis.com");
		expect(reportOnly).not.toContain("fonts.gstatic.com");
		expect(await res.text()).toBe("<p>hi</p>");
	});

	it("keeps a header a route set itself", () => {
		const res = withSecurityHeaders(new Response("x", { headers: { "Referrer-Policy": "no-referrer" } }));
		expect(res.headers.get("referrer-policy")).toBe("no-referrer");
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
	});

	it("applies API_JSON_CSP to non-JSON /api/* responses and preserves stricter handler CSP", () => {
		const apiReq = new Request(`${ORIGIN}/api/test-text`);
		const textRes = withSecurityHeaders(new Response("plain", { headers: { "Content-Type": "text/plain" } }), apiReq);
		expect(textRes.headers.get("content-security-policy")).toBe(API_JSON_CSP);
		const sandboxCsp = "default-src 'none'; sandbox; frame-ancestors 'none'";
		const sandboxRes = withSecurityHeaders(new Response("img", { headers: { "Content-Type": "image/png", "Content-Security-Policy": sandboxCsp } }), apiReq);
		expect(sandboxRes.headers.get("content-security-policy")).toBe(sandboxCsp);
	});

	it("marks /free-rank and /kru/plans noindex and keeps anonymous / private, no-cache + Vary: Cookie", async () => {
		const assets = { fetch: async () => new Response("<p>ok</p>", { headers: { "Content-Type": "text/html" } }) } as unknown as Fetcher;
		expect((await call("/free-rank", { ASSETS: assets })).headers.get("x-robots-tag")).toBe("noindex");
		expect((await call("/kru/plans", { ASSETS: assets })).headers.get("x-robots-tag")).toBe("noindex");
		const home = await call("/", { ASSETS: assets });
		expect(home.headers.get("cache-control")).toBe("private, no-cache");
		expect(home.headers.get("vary")).toBe("Cookie");
	});
});
