import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import worker from "../src/index";
import { ORIGIN } from "./helpers";

type WorkerEnv = Parameters<typeof worker.fetch>[1];
type IncomingRequest = Parameters<typeof worker.fetch>[0];

async function fetchPath(path: string, method = "GET") {
	const ctx = createExecutionContext();
	Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
	const res = await worker.fetch(
		new Request(`${ORIGIN}${path}`, { method, redirect: "manual" }) as IncomingRequest,
		env as unknown as WorkerEnv,
		ctx,
	);
	await waitOnExecutionContext(ctx);
	return res;
}

describe("Legacy /kru/* auth and public route 301 redirects", () => {
	it.each<[string, string]>([
		["/kru/login?verified=1", "/login?verified=1"],
		["/kru/register/?step=1", "/register?step=1"],
		["/kru/forgot-password", "/forgot-password"],
		["/kru/reset-password?token=abc", "/reset-password?token=abc"],
		["/kru/phone-auth?native=1", "/phone-auth?native=1"],
		["/kru/about", "/about"],
		["/kru/faq/", "/faq"],
		["/kru/contact", "/contact"],
		["/privacy", "/kru/privacy"],
		["/terms/", "/kru/terms"],
	])("redirects %s to %s with 301", async (from, expected) => {
		const res = await fetchPath(from);
		expect(res.status).toBe(301);
		expect(res.headers.get("Location")).toBe(expected);
	});
});
