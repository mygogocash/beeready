import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";

import worker from "../src/index";
import { ORIGIN, signInGuest } from "./helpers";

type Env = Parameters<typeof worker.fetch>[1];
type IncomingRequest = Parameters<typeof worker.fetch>[0];

/** The Worker's own fetch() with REPORTS_READ_TOKEN set as a Worker secret would set it. */
async function feed(token: string | undefined, authorization?: string, query = "") {
	const ctx = createExecutionContext();
	Object.defineProperty(ctx, "exports", { value: exports, configurable: true });
	const headers: Record<string, string> = authorization ? { authorization } : {};
	const res = await worker.fetch(new Request(`${ORIGIN}/api/admin/reports${query}`, { headers }) as IncomingRequest, { ...(env as unknown as Env), REPORTS_READ_TOKEN: token }, ctx);
	await waitOnExecutionContext(ctx);
	return res;
}

describe("reports inbox feed", () => {
	it("copies a new report without any user ID, logs without userId, and serves it only to the token holder", async () => {
		const log = vi.spyOn(console, "log");
		const guest = await signInGuest();
		const { id: userId } = await guest.me();
		expect((await guest.post("/api/reports", { questionId: "ana-001", reason: "typo", note: "สะกดผิด" })).status).toBe(201);
		const reportLogs = log.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("question_report"));
		expect(reportLogs.length).toBeGreaterThan(0);
		for (const l of reportLogs) {
			expect(l).not.toContain(userId);
			expect(l).not.toContain("สะกดผิด");
		}
		log.mockRestore();
		// A second report of the same question by the same learner replaces their report: no second copy.
		expect((await guest.post("/api/reports", { questionId: "ana-001", reason: "unclear", note: "x" })).status).toBe(200);

		expect((await feed(undefined, "Bearer secret")).status).toBe(404);
		expect((await feed("secret")).status).toBe(401);
		expect((await feed("secret", "Bearer wrong")).status).toBe(401);

		const ok = await feed("secret", "Bearer secret");
		expect(ok.status).toBe(200);
		const { reports } = (await ok.json()) as { reports: { id: string; questionId: string; reason: string; note: string | null; createdAt: number }[] };
		const mine = reports.filter((r) => r.questionId === "ana-001");
		expect(mine).toHaveLength(1);
		expect(mine[0]).toMatchObject({ reason: "typo", note: "สะกดผิด" });
		expect(JSON.stringify(reports)).not.toContain(userId);

		const none = await feed("secret", "Bearer secret", `?since=${Date.now() + 60_000}`);
		expect(((await none.json()) as { reports: unknown[] }).reports).toHaveLength(0);
	});
});
