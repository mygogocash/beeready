import { DEFAULT_NOTICE_PREFS, OFFICIAL_DATES, addDays, studyNotice, type KruNoticesResponse } from "@beeready/shared";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { saveSetting } from "../src/kru/settings";
import { type NoticeQueueMessage, handleNoticeQueue, notify, patchPrefs, runNoticeJob, savePrefs, savePushToken } from "../src/notices";
import type { UserProgress } from "../src/progress-do";
import { Client } from "./helpers";

const ns = exports.UserProgress as unknown as DurableObjectNamespace<UserProgress>;
const BASIC_PROFILE = { nickname: "มายด์", fullName: "", birthday: null, avatar: { id: "bee", color: "#F6B23E" }, notebook: { goal: "", why: "", affirmation: "" } };
let n = 0;

async function signUp(): Promise<{ client: Client; userId: string }> {
	const client = new Client();
	const res = await client.post("/api/auth/sign-up/email", { name: "มายด์", email: `ntc-${Date.now()}-${n++}@example.com`, password: "correct horse 8" });
	expect(res.status, JSON.stringify(res.body)).toBe(200);
	const userId = res.body.user.id as string;
	expect((await client.put("/api/kru/profile", { ...BASIC_PROFILE, expectUserId: userId })).status).toBe(200);
	return { client, userId };
}

/** Epoch ms of a Bangkok wall time on a day key. */
const bkk = (day: string, hhmm: string) => Date.parse(`${day}T${hhmm}:00+07:00`);

const inbox = async (userId: string) =>
	(await env.DB.prepare("SELECT kind, title, body, dedupe FROM notice WHERE user_id = ? ORDER BY created_at").bind(userId).all<{ kind: string; title: string; body: string; dedupe: string | null }>()).results;

describe("notifications", () => {
	it("inbox: list, unread count, read one and all", async () => {
		const { client, userId } = await signUp();
		expect((await client.get("/api/kru/notices")).body).toEqual({ items: [], unread: 0 });
		await notify(env, userId, studyNotice(null), { dedupe: "a" });
		await notify(env, userId, studyNotice(null), { dedupe: "a" }); // same event: once
		await notify(env, userId, { kind: "team", title: "ข้อความจากทีม BeeReady", body: "สวัสดี" });
		const list = (await client.get("/api/kru/notices")).body as KruNoticesResponse;
		expect(list.unread).toBe(2);
		expect(list.items.map((i) => i.kind)).toEqual(expect.arrayContaining(["study", "team"]));
		expect((await client.post("/api/kru/notices/read", { ids: [list.items[0]!.id] })).status).toBe(204);
		expect(((await client.get("/api/kru/notices")).body as KruNoticesResponse).unread).toBe(1);
		expect((await client.post("/api/kru/notices/read", {})).status).toBe(204);
		expect(((await client.get("/api/kru/notices")).body as KruNoticesResponse).unread).toBe(0);
	});

	it("quick changes to several switches at once all stay", async () => {
		const { client } = await signUp();
		await client.get("/api/kru/notices/prefs");
		const keys = ["dates", "trial", "team", "nudge", "push"] as const;
		const res = await Promise.all(keys.map((k) => client.put("/api/kru/notices/prefs", { [k]: false })));
		for (const r of res) expect(r.status).toBe(200);
		const after = (await client.get("/api/kru/notices/prefs")).body.prefs;
		for (const k of keys) expect(after[k]).toBe(false);
		expect(after.study).toBe(DEFAULT_NOTICE_PREFS.study);
	});

	it("settings: opening keeps the defaults, changes are checked, push tokens are kept per user", async () => {
		const { client, userId } = await signUp();
		const first = await client.get("/api/kru/notices/prefs");
		expect(first.body.prefs).toEqual(DEFAULT_NOTICE_PREFS);
		expect(first.body.has).toEqual({ line: false, email: true });
		const row = await env.DB.prepare("SELECT study_on, study_min, quiet_on, quiet_from_min, quiet_to_min FROM notice_pref WHERE user_id = ?").bind(userId).first();
		expect(row).toEqual({ study_on: 1, study_min: 19 * 60 + 30, quiet_on: 1, quiet_from_min: 21 * 60, quiet_to_min: 8 * 60 });
		const put = await client.put("/api/kru/notices/prefs", { studyAt: "7.5", nudge: false, quietFrom: "09:00", quietTo: "17:00" });
		expect(put.status).toBe(200);
		expect(put.body.prefs.studyAt).toBe("07:05");
		expect(put.body.prefs.nudge).toBe(false);
		expect(await env.DB.prepare("SELECT quiet_on, quiet_from_min, quiet_to_min FROM notice_pref WHERE user_id = ?").bind(userId).first()).toEqual({
			quiet_on: 1,
			quiet_from_min: 9 * 60,
			quiet_to_min: 17 * 60,
		});
		expect((await client.put("/api/kru/notices/prefs", { studyAt: "25:00" })).status).toBe(400);
		expect((await client.put("/api/kru/notices/prefs", { push: "yes" })).status).toBe(400);
		expect((await client.post("/api/kru/notices/push", { token: "nope" })).status).toBe(400);
		expect((await client.post("/api/kru/notices/push", { token: "ExponentPushToken[abcDEF123456]", platform: "ios" })).status).toBe(204);
		expect(await env.DB.prepare("SELECT user_id FROM push_token WHERE token = ?").bind("ExponentPushToken[abcDEF123456]").first("user_id")).toBe(userId);
		expect((await client.request("DELETE", "/api/kru/notices/push", { token: "ExponentPushToken[abcDEF123456]" })).status).toBe(204);
		expect(await env.DB.prepare("SELECT COUNT(*) AS c FROM push_token WHERE user_id = ?").bind(userId).first("c")).toBe(0);
	});

	it("job: the study reminder at the learner's time, once a day, not in quiet hours", async () => {
		const { userId } = await signUp();
		await savePrefs(env.DB, userId, { ...DEFAULT_NOTICE_PREFS, studyAt: "19:30" });
		const day = "2026-12-29";
		await runNoticeJob(env, ns, bkk(day, "19:15"));
		expect((await inbox(userId)).filter((x) => x.kind === "study")).toHaveLength(0);
		await runNoticeJob(env, ns, bkk(day, "19:30"));
		await runNoticeJob(env, ns, bkk(day, "19:45"));
		const study = (await inbox(userId)).filter((x) => x.kind === "study");
		expect(study).toHaveLength(1);
		expect(study[0]!.title).toBe("ได้เวลาเรียนแล้ว");
		expect(study[0]!.body).toContain("เก่งขึ้นวันละ 1%");
		// A reminder set inside the quiet hours is held back.
		const late = await signUp();
		await savePrefs(env.DB, late.userId, { ...DEFAULT_NOTICE_PREFS, studyAt: "22:00" });
		await runNoticeJob(env, ns, bkk(day, "22:00"));
		expect((await inbox(late.userId)).filter((x) => x.kind === "study")).toHaveLength(0);
	});

	it("job: quiet-hours SQL filtering does not starve an eligible learner behind 155 quiet users", async () => {
		const now = Date.now();
		const day = "2026-12-30";
		const stmts: D1PreparedStatement[] = [];
		for (let i = 0; i < 155; i++) {
			const id = `quiet_starve_${i}`;
			stmts.push(
				env.DB.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at, is_anonymous) VALUES (?, 'Q', ?, 1, ?, ?, 0)").bind(
					id,
					`${id}@example.com`,
					now - 10_000,
					now - 10_000,
				),
				env.DB.prepare(
					"INSERT INTO notice_pref (user_id, prefs, study_on, study_min, quiet_on, quiet_from_min, quiet_to_min, updated_at) VALUES (?, ?, 1, ?, 1, ?, ?, ?)",
				).bind(
					id,
					JSON.stringify({ ...DEFAULT_NOTICE_PREFS, studyAt: "10:00", quiet: true, quietFrom: "09:00", quietTo: "12:00" }),
					10 * 60,
					9 * 60,
					12 * 60,
					now,
				),
			);
		}
		// Place the eligible user alphabetically after all 155 quiet users (zz_...).
		const activeId = "zz_quiet_active";
		stmts.push(
			env.DB.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at, is_anonymous) VALUES (?, 'A', ?, 1, ?, ?, 0)").bind(
				activeId,
				`${activeId}@example.com`,
				now - 10_000,
				now - 10_000,
			),
			env.DB.prepare(
				"INSERT INTO notice_pref (user_id, prefs, study_on, study_min, quiet_on, quiet_from_min, quiet_to_min, updated_at) VALUES (?, ?, 1, ?, 0, ?, ?, ?)",
			).bind(
				activeId,
				JSON.stringify({ ...DEFAULT_NOTICE_PREFS, studyAt: "10:00", quiet: false, quietFrom: "09:00", quietTo: "12:00" }),
				10 * 60,
				9 * 60,
				12 * 60,
				now,
			),
		);
		// Batch in chunks to stay comfortably within D1 statement limits.
		for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));

		await runNoticeJob(env, ns, bkk(day, "10:00"));
		expect((await inbox(activeId)).filter((x) => x.kind === "study")).toHaveLength(1);
		expect((await inbox("quiet_starve_0")).filter((x) => x.kind === "study")).toHaveLength(0);
	});

	it("job: official dates 7 days before, from 08:00, once", async () => {
		const { userId } = await signUp();
		const apply = { ...OFFICIAL_DATES.find((d) => d.type === "apply")!, confirmed: true };
		await saveSetting(env.DB, "official-dates", [apply]);
		const day = addDays(apply.day, -7);
		await runNoticeJob(env, ns, bkk(day, "07:45"));
		expect((await inbox(userId)).filter((x) => x.kind === "dates")).toHaveLength(0);
		await runNoticeJob(env, ns, bkk(day, "08:00"));
		await runNoticeJob(env, ns, bkk(day, "08:15"));
		const dates = (await inbox(userId)).filter((x) => x.kind === "dates");
		expect(dates).toHaveLength(1);
		expect(dates[0]!.title).toBe("อีก 7 วันเปิดรับสมัครสอบ");
		expect(dates[0]!.body).toContain("รับสมัครสอบครูผู้ช่วย");
	});

	it("job: trial with 3 days left, unless a pass covers it", async () => {
		const { userId } = await signUp();
		const paid = await signUp();
		const now = Date.now();
		// Joined 27 days ago -> 30-day trial has 3 days left today (the header pill's count).
		for (const id of [userId, paid.userId]) await env.DB.prepare("UPDATE kru_learner SET added_at = ? WHERE user_id = ?").bind(now - 27 * 86_400_000, id).run();
		await env.DB.prepare("INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at) VALUES ('p1', ?, 'year', 245, ?, ?, ?)")
			.bind(paid.userId, now, now, now + 365 * 86_400_000)
			.run();
		const today = new Date(now + 7 * 3_600_000).toISOString().slice(0, 10);
		await runNoticeJob(env, ns, bkk(today, "09:00"));
		const trial = (await inbox(userId)).filter((x) => x.kind === "trial");
		expect(trial).toHaveLength(1);
		expect(trial[0]!.title).toBe("ทดลองฟรีเหลืออีก 3 วัน");
		expect((await inbox(paid.userId)).filter((x) => x.kind === "trial")).toHaveLength(0);
	});

	it("goes with the account", async () => {
		const { client, userId } = await signUp();
		await notify(env, userId, studyNotice(null));
		await client.get("/api/kru/notices/prefs");
		const del = await client.post("/api/account/delete", { confirm: "ลบ", userId, requestId: crypto.randomUUID() });
		expect(del.status, JSON.stringify(del.body)).toBe(200);
		expect(await env.DB.prepare("SELECT COUNT(*) AS c FROM notice WHERE user_id = ?").bind(userId).first("c")).toBe(0);
		expect(await env.DB.prepare("SELECT COUNT(*) AS c FROM notice_pref WHERE user_id = ?").bind(userId).first("c")).toBe(0);
	});

	it("keeps nudge_on in sync, returns merged prefs from patchPrefs, and caps push tokens at 10", async () => {
		const { userId } = await signUp();
		await savePrefs(env.DB, userId, { ...DEFAULT_NOTICE_PREFS, nudge: false });
		expect(await env.DB.prepare("SELECT nudge_on FROM notice_pref WHERE user_id = ?").bind(userId).first("nudge_on")).toBe(0);
		const merged = await patchPrefs(env.DB, userId, { ...DEFAULT_NOTICE_PREFS, nudge: true }, { nudge: true });
		expect(merged.nudge).toBe(true);
		expect(await env.DB.prepare("SELECT nudge_on FROM notice_pref WHERE user_id = ?").bind(userId).first("nudge_on")).toBe(1);
		const base = Date.now();
		for (let i = 0; i < 12; i++) {
			await savePushToken(env.DB, userId, `ExponentPushToken[token_${String(i).padStart(8, "0")}]`, "ios", base + i * 1000);
		}
		const kept = (await env.DB.prepare("SELECT token FROM push_token WHERE user_id = ? ORDER BY updated_at ASC").bind(userId).all<{ token: string }>()).results;
		expect(kept).toHaveLength(10);
		expect(kept[0]!.token).toBe("ExponentPushToken[token_00000002]");
		expect(kept[9]!.token).toBe("ExponentPushToken[token_00000011]");
	});

	it("batches Expo push messages across users in runNoticeJob and filters nudges by nudge_on", async () => {
		const now = bkk("2026-12-31", "10:00");
		const idleAt = now - 6 * 86_400_000;
		const ids = ["nudge_batch_on_1", "nudge_batch_on_2", "nudge_batch_off"];
		await env.DB.batch([
			...ids.map((id) =>
				env.DB.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at, is_anonymous) VALUES (?, 'N', ?, 1, ?, ?, 0)").bind(id, `${id}@example.com`, idleAt, idleAt),
			),
			...ids.map((id) =>
				env.DB.prepare("INSERT INTO set_run (set_id, user_id, finished_at) VALUES ('s1', ?, ?)").bind(id, idleAt),
			),
			env.DB.prepare("INSERT INTO push_token (token, user_id, platform, updated_at) VALUES ('ExponentPushToken[batch_user_001]', 'nudge_batch_on_1', 'ios', ?)").bind(now),
			env.DB.prepare("INSERT INTO push_token (token, user_id, platform, updated_at) VALUES ('ExponentPushToken[batch_user_002]', 'nudge_batch_on_2', 'ios', ?)").bind(now),
			env.DB.prepare(
				"INSERT INTO notice_pref (user_id, prefs, study_on, study_min, quiet_on, quiet_from_min, quiet_to_min, nudge_on, updated_at) VALUES ('nudge_batch_off', ?, 1, 1170, 0, 1320, 420, 0, ?)",
			).bind(JSON.stringify({ ...DEFAULT_NOTICE_PREFS, nudge: false, quiet: false }), now),
		]);
		const origFetch = globalThis.fetch;
		const expoBodies: unknown[][] = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			if (String(input).includes("exp.host")) {
				expoBodies.push(JSON.parse(String(init?.body ?? "[]")) as unknown[]);
				return new Response(JSON.stringify({ data: [{ status: "ok" }, { status: "ok" }] }), { status: 200, headers: { "content-type": "application/json" } });
			}
			return origFetch(input, init);
		}) as typeof fetch;
		try {
			await runNoticeJob(env, ns, now);
		} finally {
			globalThis.fetch = origFetch;
		}
		expect((await inbox("nudge_batch_on_1")).filter((x) => x.kind === "nudge")).toHaveLength(1);
		expect((await inbox("nudge_batch_on_2")).filter((x) => x.kind === "nudge")).toHaveLength(1);
		expect((await inbox("nudge_batch_off")).filter((x) => x.kind === "nudge")).toHaveLength(0);
		expect(expoBodies).toHaveLength(1);
		expect(expoBodies[0]).toHaveLength(2);
	});

	it("enqueues batches of <=100 via NOTICE_QUEUE when bound and delivers them via handleNoticeQueue", async () => {
		const day = "2027-01-02";
		const now = bkk(day, "14:00");
		const stmts: D1PreparedStatement[] = [];
		for (let i = 0; i < 120; i++) {
			const id = `q_study_${i}`;
			stmts.push(
				env.DB.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at, is_anonymous) VALUES (?, 'Q', ?, 1, ?, ?, 0)").bind(
					id,
					`${id}@example.com`,
					now - 10_000,
					now - 10_000,
				),
				env.DB.prepare(
					"INSERT INTO notice_pref (user_id, prefs, study_on, study_min, quiet_on, quiet_from_min, quiet_to_min, updated_at) VALUES (?, ?, 1, ?, 0, 1320, 480, ?)",
				).bind(
					id,
					JSON.stringify({ ...DEFAULT_NOTICE_PREFS, studyAt: "14:00", quiet: false }),
					14 * 60,
					now,
				),
			);
		}
		for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));

		const batches: { body: NoticeQueueMessage }[][] = [];
		const fakeQueue = {
			async sendBatch(items: Iterable<{ body: NoticeQueueMessage }>) {
				batches.push([...items]);
			},
		} as unknown as Queue<NoticeQueueMessage>;

		const stats = await runNoticeJob({ ...env, NOTICE_QUEUE: fakeQueue }, ns, now);
		expect(stats.study).toBe(120);
		expect(batches).toHaveLength(2);
		expect(batches[0]).toHaveLength(100);
		expect(batches[1]).toHaveLength(20);
		// Enqueued messages were NOT delivered inline yet.
		expect(await inbox("q_study_0")).toHaveLength(0);

		// Consume a valid message, an invalid poison message, and verify ack().
		const acked: string[] = [];
		const retried: string[] = [];
		const firstMsg = batches[0]![0]!.body;
		const secondMsg = batches[0]![1]!.body;
		const fakeBatch = {
			messages: [
				{ id: "m1", body: firstMsg, ack: () => acked.push("m1"), retry: () => retried.push("m1") },
				{ id: "m2", body: { ...secondMsg, inboxOnly: true }, ack: () => acked.push("m2"), retry: () => retried.push("m2") },
				{ id: "m-bad", body: null as unknown as NoticeQueueMessage, ack: () => acked.push("m-bad"), retry: () => retried.push("m-bad") },
			],
		} as unknown as MessageBatch<NoticeQueueMessage>;
		await handleNoticeQueue(fakeBatch, env, ns);
		expect(acked).toEqual(expect.arrayContaining(["m1", "m2", "m-bad"]));
		expect(retried).toEqual([]);
		expect((await inbox("q_study_0")).filter((x) => x.kind === "study")).toHaveLength(1);
		expect((await inbox("q_study_1")).filter((x) => x.kind === "study")).toHaveLength(1);

		// D1 error during delivery triggers retry().
		const brokenEnv = {
			...env,
			DB: {
				prepare() {
					throw new Error("d1 down");
				},
				batch() {
					throw new Error("d1 down");
				},
			} as unknown as D1Database,
		};
		const retryIds: string[] = [];
		await handleNoticeQueue(
			{
				messages: [{ id: "m-retry", body: batches[0]![2]!.body, ack: () => {}, retry: () => retryIds.push("m-retry") }],
			} as unknown as MessageBatch<NoticeQueueMessage>,
			brokenEnv,
		);
		expect(retryIds).toEqual(["m-retry"]);
	});
});
