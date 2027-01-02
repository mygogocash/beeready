import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { MAX_DAILY_FUNNEL_REFS, cleanTag, countStep, saveSource } from "../src/funnel";
import { Client } from "./helpers";

describe("funnel", () => {
	it("counts a step per day and ref without storing anything about the visitor", async () => {
		await countStep(env.DB, "register_start", "post1", Date.UTC(2026, 11, 24, 3));
		await countStep(env.DB, "register_start", "post1", Date.UTC(2026, 11, 24, 4));
		await countStep(env.DB, "register_start", null, Date.UTC(2026, 11, 24, 4));
		const rows = (await env.DB.prepare("SELECT ref, n FROM funnel_count WHERE day = '2026-12-24' AND event = 'register_start' ORDER BY ref").all<{ ref: string; n: number }>()).results;
		expect(rows).toEqual([{ ref: "", n: 1 }, { ref: "post1", n: 2 }]);
	});
	it("caps distinct ref tags per day and event by bucketing extra tags into other", async () => {
		const ts = Date.UTC(2026, 11, 20, 3);
		const stmts = [];
		for (let i = 0; i < MAX_DAILY_FUNNEL_REFS; i++) {
			stmts.push(env.DB.prepare("INSERT INTO funnel_count (day, event, ref, n) VALUES ('2026-12-20', 'plan_click', ?, 1)").bind(`tag-${i}`));
		}
		await env.DB.batch(stmts);
		// Existing tag still increments its own row; unseen tags roll into 'other'.
		await countStep(env.DB, "plan_click", "tag-0", ts);
		await countStep(env.DB, "plan_click", "overflow-a", ts);
		await countStep(env.DB, "plan_click", "overflow-b", ts);
		const distinct = await env.DB.prepare("SELECT COUNT(*) AS c FROM funnel_count WHERE day = '2026-12-20' AND event = 'plan_click'").first<number>("c");
		expect(distinct).toBe(MAX_DAILY_FUNNEL_REFS + 1);
		expect(await env.DB.prepare("SELECT n FROM funnel_count WHERE day = '2026-12-20' AND event = 'plan_click' AND ref = 'tag-0'").first<number>("n")).toBe(2);
		expect(await env.DB.prepare("SELECT n FROM funnel_count WHERE day = '2026-12-20' AND event = 'plan_click' AND ref = 'other'").first<number>("n")).toBe(2);
	});
	it("cleans tags", () => {
		expect(cleanTag(" Post-1 ")).toBe("post-1");
		expect(cleanTag("a b")).toBeNull();
		expect(cleanTag("<script>")).toBeNull();
	});
	it("saves a source once", async () => {
		const id = `u-${Date.now()}`;
		await env.DB.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?1, 'x', ?2, 1, 0, 0)").bind(id, `${id}@example.com`).run();
		expect(await saveSource(env.DB, id, { ref: "qr7", utmSource: "facebook" })).toBe(true);
		expect(await saveSource(env.DB, id, { ref: "other" })).toBe(false);
		expect(await saveSource(env.DB, id, {})).toBe(false);
		const row = await env.DB.prepare("SELECT ref, utm_source FROM signup_source WHERE user_id = ?").bind(id).first();
		expect(row).toEqual({ ref: "qr7", utm_source: "facebook" });
	});
	it("POST /api/funnel counts a known step and refuses others", async () => {
		const c = new Client();
		expect((await c.post("/api/funnel", { event: "landing_cta", ref: "qrtest" })).status).toBe(204);
		expect((await c.post("/api/funnel", { event: "not_a_step" })).status).toBe(400);
		const row = await env.DB.prepare("SELECT SUM(n) AS n FROM funnel_count WHERE event = 'landing_cta' AND ref = 'qrtest'").first<{ n: number }>();
		expect(row?.n).toBe(1);
	});
	it("POST /api/kru/source saves once for a signed-in learner", async () => {
		const c = new Client();
		const res = await c.post("/api/auth/sign-up/email", { name: "a", email: `src-${Date.now()}@example.com`, password: "honey-pass-123" });
		expect(res.status).toBe(200);
		const first = await c.post("/api/kru/source", { ref: "poster2", utmSource: "line" });
		expect(first.body).toEqual({ saved: true });
		expect((await c.post("/api/kru/source", { ref: "poster3" })).body).toEqual({ saved: false });
	});
});

describe("health check", () => {
	it("deep check reaches the database", async () => {
		const res = await new Client().get("/api/health/deep");
		expect(res.status).toBe(200);
		expect(res.body).toEqual({ ok: true });
	});
});
