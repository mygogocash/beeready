/**
 * The question bank comes from the private content bucket (R2, binding CONTENT), not the bundle:
 * the public /packs routes, catalog versions (a set is checked and scored against the version it
 * was played on, and old versions keep working after a publish), the caches, and an empty or
 * broken bucket (503, never a guess).
 */
import {
	CURRENT_CATALOG_KEY,
	type Catalog,
	type KeyedPack,
	answerFieldPaths,
	catalogKey,
	keyedPackKey,
	publicPackJson,
	publicPackKey,
	toPublicPack,
} from "@beeready/shared";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";

import { CONTENT_CACHE, CURRENT_TTL_MS, cacheUrl, clearContentCache, contentAt, currentContent } from "../src/content";
import { clearCaches, emptyBucket, fixtureCatalog, fixturePacks, putContent } from "./content-fixture";
import { Client, answersFor, attempt, exam, question, signInGuest, unit, validProfile } from "./helpers";

const ANALYTIC = exam.subjects!.find((s) => s.id === "analytic")!.pack;

/**
 * Catalog version 3: the analytic pack becomes v3 and ana-001 gets another right answer and
 * explanation (an edit published from the admin). Everything else stays as in version 2.
 */
function publishV3(): { catalog: Catalog; pack: KeyedPack; path: string; answer: number } {
	const path = ANALYTIC.replace(".v2.json", ".v3.json");
	const old = fixturePacks[ANALYTIC]!;
	const answer = (question("ana-001").answerIndex + 1) % 4;
	const pack: KeyedPack = {
		...old,
		version: 3,
		questions: old.questions.map((q) => (q.id === "ana-001" ? { ...q, answerIndex: answer, explanation: "คำอธิบายสมมติ ฉบับที่ 3" } : q)),
	};
	const catalog: Catalog = structuredClone(fixtureCatalog);
	catalog.version = 3;
	catalog.exams.find((e) => e.id === exam.id)!.subjects!.find((s) => s.id === "analytic")!.pack = path;
	return { catalog, pack, path, answer };
}

afterEach(async () => {
	// Back to the fixture as test/setup.ts left it, with nothing cached.
	await emptyBucket(env.CONTENT);
	await putContent(env.CONTENT, fixtureCatalog, fixturePacks);
	await clearCaches();
});

describe("GET /packs: the catalog and the public packs, from the bucket", () => {
	it("serves the live catalog, revalidated by ETag", async () => {
		const client = new Client();
		const res = await client.get("/packs/catalog.json");
		expect(res.status).toBe(200);
		expect(res.body).toEqual(fixtureCatalog);
		expect(res.headers.get("cache-control")).toBe("no-cache");
		expect(res.headers.get("etag")).toBe(`"catalog-v${fixtureCatalog.version}"`);

		const raw = await import("cloudflare:workers").then(({ exports }) =>
			exports.default!.fetch(new Request("http://localhost/packs/catalog.json", { headers: { "If-None-Match": `"catalog-v${fixtureCatalog.version}"` } })),
		);
		expect(raw.status).toBe(304);
	});

	it("serves each public pack exactly as published, without answers", async () => {
		const client = new Client();
		for (const [path, pack] of Object.entries(fixturePacks)) {
			const res = await client.get(path);
			expect(res.status, path).toBe(200);
			expect(res.body).toEqual(toPublicPack(pack));
			expect(answerFieldPaths(res.body)).toEqual([]);
			expect(res.headers.get("cache-control")).toBe("public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400");
		}
	});

	it("never serves a keyed object, and 404s anything that is not a published pack", async () => {
		const client = new Client();
		// The keyed copy exists, the public one does not: nothing is served.
		await env.CONTENT.delete(publicPackKey(ANALYTIC));
		expect((await client.get(ANALYTIC)).status).toBe(404);
		for (const path of [
			"/packs/ocsc-a/analytic.v1.json",
			"/packs/ocsc-a/analytic.v9.json",
			"/packs/catalog.v1.json",
			"/packs/sample-5.json",
			"/packs/keyed/packs/ocsc-a/civil.v2.json",
			"/packs/ocsc-a/civil.v2.json.bak",
			"/packs/OCSC-A/civil.v2.json",
			"/packs/ocsc-a/civil.v02.json",
			"/packs/",
		]) {
			const res = await client.get(path);
			expect(res.status, path).toBe(404);
			expect(JSON.stringify(res.body)).not.toMatch(/answerIndex|explanation/);
		}
		expect((await client.post("/packs/catalog.json", {})).status).toBe(405);
	});

	it("refuses a public object that carries an answer field", async () => {
		const pack = fixturePacks[ANALYTIC]!;
		await env.CONTENT.put(publicPackKey(ANALYTIC), JSON.stringify({ ...toPublicPack(pack), questions: pack.questions }));
		const res = await new Client().get(ANALYTIC);
		expect(res.status).toBe(500);
		expect(res.body).toEqual({ error: "pack_unavailable" });
	});
});

describe("catalog versions: a set is checked and scored as it was asked", () => {
	it("checks a practice answer against the version the lesson was loaded from", async () => {
		const v3 = publishV3();
		await putContent(env.CONTENT, v3.catalog, { [v3.path]: v3.pack });
		await clearCaches();
		const guest = await signInGuest();
		const old = question("ana-001").answerIndex;

		const onV2 = await guest.get(`/api/check?q=ana-001&c=${old}&v=2`);
		expect(onV2.body).toMatchObject({ correct: true, answerIndex: old, explanation: question("ana-001").explanation });
		const onV3 = await guest.get(`/api/check?q=ana-001&c=${old}&v=3`);
		expect(onV3.body).toMatchObject({ correct: false, answerIndex: v3.answer, explanation: "คำอธิบายสมมติ ฉบับที่ 3" });
		// Clients shipped before R2 sent no version and still need the legacy answers.
		expect((await guest.get(`/api/check?q=ana-001&c=${old}`)).body).toMatchObject({ correct: true });

		for (const v of ["4", "0", "-1", "x", "1.5", "9999999999"]) {
			const res = await guest.get(`/api/check?q=ana-001&c=0&v=${v}`);
			expect(res.status, `v=${v}`).toBe(400);
			expect(res.body).toEqual({ error: "invalid_version" });
		}
	});

	it("scores an attempt against its catalog version, before and after a publish", async () => {
		const guest = await signInGuest();
		await guest.put("/api/profile", validProfile);
		const ids = unit("ana-u1").questionIds;
		// Started on version 2, sent after version 3 is live (an offline queue): scored on version 2.
		const v3 = publishV3();
		await putContent(env.CONTENT, v3.catalog, { [v3.path]: v3.pack });
		await clearCaches();

		const onV2 = await guest.post("/api/attempts", attempt("lesson", "ana-u1", answersFor(ids), { catalogVersion: 2 }));
		expect(onV2.status).toBe(201);
		expect(onV2.body.attempt).toMatchObject({ total: 5, correct: 5 });

		const onV3 = await guest.post("/api/attempts", attempt("lesson", "ana-u1", answersFor(ids), { catalogVersion: 3 }));
		expect(onV3.status).toBe(201);
		expect(onV3.body.attempt).toMatchObject({ total: 5, correct: 4 });

		const unknown = await guest.post("/api/attempts", attempt("lesson", "ana-u1", answersFor(ids), { catalogVersion: 7 }));
		expect(unknown.status).toBe(400);
		expect(unknown.body).toEqual({ error: "invalid_version" });
		const malformed = await guest.post("/api/attempts", attempt("lesson", "ana-u1", answersFor(ids), { catalogVersion: "2" as never }));
		expect(malformed.status).toBe(400);
		expect((await guest.progress()).totals.attempts).toBe(2);
	});

	it("a mock exam's review shows the answers of the version it was taken on", async () => {
		const guest = await signInGuest();
		const oldPath = exam.mocks![0]!.pack;
		const newPath = oldPath.replace(".v2.json", ".v3.json");
		const oldPack = fixturePacks[oldPath]!;
		const first = oldPack.questions[0]!;
		const changed = { ...first, answerIndex: (first.answerIndex + 1) % first.choices.length, explanation: "คำอธิบายสมมติสำหรับข้อสอบฉบับใหม่" };
		const catalog = structuredClone(fixtureCatalog);
		catalog.version = 3;
		catalog.exams.find((e) => e.id === exam.id)!.mocks![0]!.pack = newPath;
		await putContent(env.CONTENT, catalog, {
			[newPath]: { ...oldPack, version: 3, questions: [changed, ...oldPack.questions.slice(1)] },
		});
		await clearCaches();
		const answers = answersFor(oldPack.questions.map((q) => q.id));
		const onV2 = await guest.post("/api/attempts", attempt("mock", exam.mocks![0]!.id, answers, { catalogVersion: 2 }));
		expect(onV2.status).toBe(201);
		expect(onV2.body.review.find((q: { questionId: string }) => q.questionId === first.id)).toMatchObject({
			answerIndex: first.answerIndex, explanation: first.explanation, correct: true,
		});
		const onV3 = await guest.post("/api/attempts", attempt("mock", exam.mocks![0]!.id, answers, { catalogVersion: 3 }));
		expect(onV3.status).toBe(201);
		expect(onV3.body.review.find((q: { questionId: string }) => q.questionId === first.id)).toMatchObject({
			answerIndex: changed.answerIndex, explanation: changed.explanation, correct: false,
		});
	});

	it("keeps serving an older version's public packs after a publish", async () => {
		const v3 = publishV3();
		await putContent(env.CONTENT, v3.catalog, { [v3.path]: v3.pack });
		await clearCaches();
		const client = new Client();
		expect((await client.get(ANALYTIC)).body).toEqual(toPublicPack(fixturePacks[ANALYTIC]!));
		expect((await client.get(v3.path)).body).toEqual(toPublicPack(v3.pack));
		expect((await client.get("/packs/catalog.json")).body.version).toBe(3);
		expect((await client.get("/packs/catalog.json?v=2")).body).toEqual(fixtureCatalog);
		expect((await client.get("/packs/catalog.json?v=99")).status).toBe(404);
	});

	it("reports name a question of the version it was shown from", async () => {
		const guest = await signInGuest();
		expect((await guest.post("/api/reports", { questionId: "ana-001", reason: "unclear", catalogVersion: 2 })).status).toBe(201);
		expect((await guest.post("/api/reports", { questionId: "ana-002", reason: "unclear", catalogVersion: 5 })).status).toBe(400);
	});
});

describe("caching", () => {
	it("re-reads catalog/current.json only after CURRENT_TTL_MS", async () => {
		const now = Date.now();
		const first = await currentContent(env, now);
		expect(first.version).toBe(2);
		expect(await currentContent(env, now + 1_000)).toBe(first);

		const v3 = publishV3();
		await putContent(env.CONTENT, v3.catalog, { [v3.path]: v3.pack });
		// Within the TTL the isolate keeps the version it has; a later request sees the publish once
		// the in-memory TTL (and the edge cache's equal max-age) has passed.
		expect((await currentContent(env, now + CURRENT_TTL_MS - 1)).version).toBe(2);
		await (await caches.open(CONTENT_CACHE)).delete(cacheUrl(env, CURRENT_CATALOG_KEY));
		expect((await currentContent(env, now + CURRENT_TTL_MS)).version).toBe(3);
	});

	it("keeps an immutable version in the Cache API, so a cold isolate need not read R2", async () => {
		await clearCaches();
		const warm = await contentAt(env, 2);
		expect(warm?.version).toBe(2);
		// A new isolate (empty memory) while R2 has lost the objects: the edge cache still has them.
		clearContentCache({ keepEdge: true });
		await env.CONTENT.delete([catalogKey(2), keyedPackKey(ANALYTIC)]);
		const cold = await contentAt(env, 2);
		expect(cold?.checkableQuestion("ana-001")?.answerIndex).toBe(question("ana-001").answerIndex);
		expect(cold).not.toBe(warm);
	});

	it("returns null for a version the bucket does not have, and finds it once it is published", async () => {
		expect(await contentAt(env, 3)).toBeNull();
		const v3 = publishV3();
		await putContent(env.CONTENT, v3.catalog, { [v3.path]: v3.pack }, { current: false });
		expect((await contentAt(env, 3))?.version).toBe(3);
	});
});

describe("an empty or broken bucket fails closed", () => {
	async function brokenBucket(change: () => Promise<void>) {
		await change();
		await clearCaches();
	}

	it("answers 503 content_unavailable, and logs why", async () => {
		const guest = await signInGuest();
		await brokenBucket(() => emptyBucket(env.CONTENT));
		const logged: string[] = [];
		const original = console.error;
		console.error = (line: unknown) => logged.push(String(line));
		try {
			for (const [method, path, body] of [
				["GET", "/api/check?q=ana-001&c=0"],
				["GET", "/api/progress"],
				["PUT", "/api/profile", validProfile],
				["POST", "/api/attempts", attempt("lesson", "ana-u1", answersFor(unit("ana-u1").questionIds))],
				["POST", "/api/reports", { questionId: "ana-001", reason: "unclear" }],
				["GET", "/packs/catalog.json"],
			] as const) {
				const res = await guest.request(method, path, body);
				expect(res.status, path).toBe(503);
				expect(res.body, path).toEqual({ error: "content_unavailable" });
				expect(res.headers.get("retry-after")).toBe("30");
			}
		} finally {
			console.error = original;
		}
		expect(logged.some((l) => l.includes('"event":"content_unavailable"') && l.includes(CURRENT_CATALOG_KEY))).toBe(true);
		// Pages and health do not need content.
		expect((await guest.get("/api/health")).status).toBe(200);
		expect((await guest.get("/api/me")).status).toBe(200);
	});

	it("refuses a version whose packs are missing or do not fit the catalog", async () => {
		await brokenBucket(() => env.CONTENT.delete(keyedPackKey(ANALYTIC)));
		expect((await new Client().get("/packs/catalog.json")).status).toBe(503);

		const civil = exam.subjects!.find((s) => s.id === "civil")!.pack;
		const broken = { ...fixturePacks[civil]!, questions: fixturePacks[civil]!.questions.slice(1) };
		await emptyBucket(env.CONTENT);
		await brokenBucket(() => putContent(env.CONTENT, fixtureCatalog, { ...fixturePacks, [civil]: broken }));
		const res = await new Client().get("/packs/catalog.json");
		expect(res.status).toBe(503);
	});

	it("the public copy written by the publish is the browser's pack, byte for byte", async () => {
		const object = await env.CONTENT.get(publicPackKey(ANALYTIC));
		expect(await object!.text()).toBe(publicPackJson(fixturePacks[ANALYTIC]!));
		expect(fixtureCatalog.fixture).toBe(true);
	});
});
