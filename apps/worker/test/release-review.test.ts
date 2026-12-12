/**
 * Fixes for the review of the move to the private content bucket:
 * 1. only completed releases are served: a version an interrupted or losing publish left in the
 *    bucket is not, also after a later release;
 * 2. a question report keeps the catalog version it was made on (one question ID can name several
 *    revisions), with a migration for objects made before;
 * 3. a call that waited for the content bucket while the user's object was reset or exported (a
 *    guest moving to an account) writes nothing.
 */
import { CURRENT_CATALOG_KEY, type Catalog, type CurrentCatalog, type KeyedPack } from "@beeready/shared";
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";

import { currentContent } from "../src/content";
import { scoreRequest } from "../src/index";
import { type ScoredAttempt, isProgressChanged } from "../src/progress-do";
import { clearCaches, emptyBucket, fixtureCatalog, fixturePacks, putContent } from "./content-fixture";
import { Client, answersFor, attempt, exam, signInGuest, unit, userProgress, validProfile } from "./helpers";

const ANALYTIC = exam.subjects!.find((s) => s.id === "analytic")!.pack;
const PRACTICE = (exam.subjects ?? []).flatMap((s) => s.units.flatMap((u) => u.questionIds));

/** Catalog `version`: the analytic pack moves to that version, with another answer for ana-001. */
function edition(version: number): { catalog: Catalog; pack: KeyedPack; path: string } {
	const path = ANALYTIC.replace(".v2.json", `.v${version}.json`);
	const old = fixturePacks[ANALYTIC]!;
	const pack: KeyedPack = {
		...old,
		version,
		questions: old.questions.map((q) =>
			q.id === "ana-001" ? { ...q, answerIndex: (q.answerIndex + 1) % 4, explanation: `คำอธิบายสมมติ ฉบับที่ ${version}` } : q,
		),
	};
	const catalog: Catalog = structuredClone(fixtureCatalog);
	catalog.version = version;
	catalog.exams.find((e) => e.id === exam.id)!.subjects!.find((s) => s.id === "analytic")!.pack = path;
	return { catalog, pack, path };
}

afterEach(async () => {
	await emptyBucket(env.CONTENT);
	await putContent(env.CONTENT, fixtureCatalog, fixturePacks);
	await clearCaches();
});

describe("only completed releases are served", () => {
	it("hides a version whose publish never moved the pointer, also after a later release", async () => {
		const guest = await signInGuest();
		const staged = edition(3);
		await putContent(env.CONTENT, staged.catalog, { [staged.path]: staged.pack }, { current: false });
		const expectHidden = async () => {
			expect((await guest.get("/packs/catalog.json?v=3")).status).toBe(404);
			expect((await guest.get(staged.path)).status).toBe(404);
			expect((await guest.get("/api/check?q=ana-001&c=0&v=3")).body).toEqual({ error: "invalid_version" });
			const lesson = attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds), { catalogVersion: 3 });
			expect((await guest.post("/api/attempts", lesson)).body).toEqual({ error: "invalid_version" });
			expect((await guest.post("/api/reports", { questionId: "ana-001", reason: "unclear", catalogVersion: 3 })).status).toBe(400);
		};
		await expectHidden();

		// The next publish skips the reserved version 3 and releases version 4.
		const next = edition(4);
		await putContent(env.CONTENT, next.catalog, { [next.path]: next.pack });
		await clearCaches();
		expect(await (await env.CONTENT.get(CURRENT_CATALOG_KEY))?.json<CurrentCatalog>()).toMatchObject({ version: 4, released: [2, 4] });
		await expectHidden();
		for (const path of ["/packs/catalog.json?v=4", next.path, "/packs/catalog.json?v=2", ANALYTIC]) {
			expect((await guest.get(path)).status, path).toBe(200);
		}
	});

	it("serves a release this isolate has not seen yet, by re-reading the pointer", async () => {
		const client = new Client();
		expect((await client.get("/packs/catalog.json")).body.version).toBe(2);
		const v3 = edition(3);
		// Released elsewhere: this isolate's copy of the pointer still says version 2.
		await putContent(env.CONTENT, v3.catalog, { [v3.path]: v3.pack });
		expect((await client.get("/packs/catalog.json?v=3")).status).toBe(200);
		expect((await client.get(v3.path)).status).toBe(200);
	});
});

describe("question reports keep their catalog version", () => {
	it("keeps one report per question and version, and logs the version", async () => {
		const v3 = edition(3);
		await putContent(env.CONTENT, v3.catalog, { [v3.path]: v3.pack });
		await clearCaches();
		const guest = await signInGuest();
		const { id } = await guest.me();
		const logged: Record<string, unknown>[] = [];
		const original = console.log;
		console.log = (line: unknown) => {
			const event = typeof line === "string" && line.startsWith("{") ? (JSON.parse(line) as Record<string, unknown>) : null;
			if (event?.event === "question_report") logged.push(event);
		};
		try {
			const report = (catalogVersion: number | undefined, reason: string, note: string) =>
				guest.post("/api/reports", { questionId: "ana-001", reason, note, catalogVersion });
			expect((await report(2, "wrong-answer", "on v2")).status).toBe(201);
			// Another revision of the same question: a new report, not a replacement of the first.
			expect((await report(3, "typo", "on v3")).status).toBe(201);
			expect((await report(3, "unclear", "on v3 again")).status).toBe(200);
			// A client from before R2 sends no version: its question is the v2 one.
			expect((await report(undefined, "unclear", "legacy")).status).toBe(200);
		} finally {
			console.log = original;
		}
		const reports = (await userProgress(id).exportData()).reports.sort((a, b) => a.catalog_version! - b.catalog_version!);
		expect(reports).toMatchObject([
			{ question_id: "ana-001", catalog_version: 2, reason: "unclear", note: "legacy" },
			{ question_id: "ana-001", catalog_version: 3, reason: "unclear", note: "on v3 again" },
		]);
		expect(logged).toMatchObject([
			{ questionId: "ana-001", catalogVersion: 2, reason: "wrong-answer" },
			{ questionId: "ana-001", catalogVersion: 3, reason: "typo" },
		]);
	});

	it("migrates a version-2 object: its reports were made on catalog v2", async () => {
		const guest = await signInGuest();
		const { id } = await guest.me();
		expect((await guest.post("/api/reports", { questionId: "ana-002", reason: "unclear" })).status).toBe(201);
		// Turn the object back into a version-2 one: reports without catalog_version.
		await runInDurableObject(userProgress(id), (instance, state) => {
			const sql = state.storage.sql;
			sql.exec(`DROP TABLE reports`);
			sql.exec(`CREATE TABLE reports (id TEXT PRIMARY KEY, question_id TEXT NOT NULL, reason TEXT NOT NULL, note TEXT, created_at INTEGER NOT NULL)`);
			sql.exec(`INSERT INTO reports (id, question_id, reason, note, created_at) VALUES ('old', 'ana-001', 'typo', NULL, ?)`, Date.now());
			sql.exec(`UPDATE meta SET value = '2' WHERE key = 'schema_version'`);
			(instance as unknown as { schemaReady: boolean }).schemaReady = false;
		});
		// The migrated report counts as the v2 one: a v2 report replaces it.
		expect((await guest.post("/api/reports", { questionId: "ana-001", reason: "unclear", catalogVersion: 2 })).status).toBe(200);
		expect((await userProgress(id).exportData()).reports).toMatchObject([
			{ id: "old", question_id: "ana-001", reason: "unclear", catalog_version: 2 },
		]);
	});
});

describe("a call that waited for content while the object was reset or moved writes nothing", () => {
	async function scoredDrill(): Promise<{ id: string; userId: string; drill: ScoredAttempt }> {
		const guest = await signInGuest();
		const { id: userId } = await guest.me();
		await guest.put("/api/profile", validProfile);
		const result = scoreRequest(await currentContent(env), attempt("drill", "drill", answersFor(PRACTICE.slice(0, 3))), Date.now());
		if ("error" in result) throw new Error(result.error);
		return { id: result.attempt.id, userId, drill: result.attempt };
	}

	it("does not undo a reset", async () => {
		const { userId, drill } = await scoredDrill();
		await runInDurableObject(userProgress(userId), async (instance) => {
			// Both calls wait for content; the reset runs during that wait.
			const recording = instance.recordAttempt(userId, drill);
			const saving = instance.saveProfile(userId, { ...validProfile, unlocked: {}, placementPct: null, updatedAt: Date.now() });
			await instance.erase();
			const outcomes = await Promise.allSettled([recording, saving]);
			for (const outcome of outcomes) {
				expect(outcome.status === "rejected" && isProgressChanged(outcome.reason), JSON.stringify(outcome)).toBe(true);
			}
			expect(instance.exportData()).toEqual({ version: 1, profile: null, attempts: [], reports: [] });
		});
	});

	it("does not write to a guest after its progress was exported for a move", async () => {
		const { id, userId, drill } = await scoredDrill();
		await runInDurableObject(userProgress(userId), async (instance) => {
			const recording = instance.recordAttempt(userId, drill);
			const dump = instance.exportData();
			await expect(recording).rejects.toMatchObject({ name: "ProgressChangedError" });
			expect(dump.attempts).toEqual([]);
			expect(instance.exportData().attempts).toEqual([]);
			// Sent again (as the app does after a 503), it is written.
			await instance.recordAttempt(userId, drill);
			expect(instance.exportData().attempts.map((a) => a.id)).toEqual([id]);
		});
	});
});
