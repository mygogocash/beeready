import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import worker from "../src/index";

type Env = Parameters<typeof worker.fetch>[1];
type IncomingRequest = Parameters<typeof worker.fetch>[0];

async function req(url: string, init?: RequestInit, extra: Partial<Env> = {}) {
	const ctx = createExecutionContext();
	Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
	const res = await worker.fetch(new Request(url, init) as IncomingRequest, { ...(env as unknown as Env), ...extra }, ctx);
	await waitOnExecutionContext(ctx);
	return res;
}

describe("canonical host redirects", () => {
	const prod = { BETTER_AUTH_URL: "https://beeready.ing" };

	it("301-redirects GET on www.beeready.ing to beeready.ing preserving path and query", async () => {
		const res = await req("https://www.beeready.ing/kru/plans?ref=p1", undefined, prod);
		expect(res.status).toBe(301);
		expect(res.headers.get("location")).toBe("https://beeready.ing/kru/plans?ref=p1");
	});

	it("301-redirects GET on legacy beeready.formulal.cc to beeready.ing", async () => {
		const res = await req("https://beeready.formulal.cc/kru/privacy", undefined, prod);
		expect(res.status).toBe(301);
		expect(res.headers.get("location")).toBe("https://beeready.ing/kru/privacy");
	});

	it("301-redirects HEAD on www.beeready.ing", async () => {
		const res = await req("https://www.beeready.ing/", { method: "HEAD" }, prod);
		expect(res.status).toBe(301);
		expect(res.headers.get("location")).toBe("https://beeready.ing/");
	});

	it("serves beeready.ing directly without a redirect loop", async () => {
		const res = await req("https://beeready.ing/api/health", undefined, prod);
		expect(res.status).toBe(200);
	});

	it("does not redirect POST requests", async () => {
		const res = await req("https://beeready.formulal.cc/api/health", { method: "POST" }, prod);
		expect(res.status).not.toBe(301);
	});

	it("does not redirect outside beeready.ing prod mode", async () => {
		const res = await req("https://beeready.formulal.cc/api/health");
		expect(res.status).toBe(200);
	});
});
