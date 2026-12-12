/**
 * The synthetic fixture (content/fixture: fake questions with the real structure) and a helper that
 * writes content into the test content bucket the way the admin publishes it (layout in
 * packages/shared/src/content-bucket.ts). test/setup.ts seeds the fixture before each test file.
 */
import {
	CURRENT_CATALOG_KEY,
	type Catalog,
	type CurrentCatalog,
	type KeyedPack,
	catalogKey,
	catalogPackPaths,
	keyedPackKey,
	publicPackJson,
	publicPackKey,
} from "@beeready/shared";

import { clearContentCache } from "../src/content";
import catalogJson from "../../../content/fixture/catalog.json";
import analyticJson from "../../../content/fixture/packs/ocsc-a/analytic.v2.json";
import civilJson from "../../../content/fixture/packs/ocsc-a/civil.v2.json";
import englishJson from "../../../content/fixture/packs/ocsc-a/english.v2.json";
import mock1Json from "../../../content/fixture/packs/ocsc-a/mock-1.v2.json";

export const fixtureCatalog = catalogJson as unknown as Catalog;

/** Keyed by the catalog's pack path. */
export const fixturePacks: Readonly<Record<string, KeyedPack>> = {
	"/packs/ocsc-a/analytic.v2.json": analyticJson as unknown as KeyedPack,
	"/packs/ocsc-a/english.v2.json": englishJson as unknown as KeyedPack,
	"/packs/ocsc-a/civil.v2.json": civilJson as unknown as KeyedPack,
	"/packs/ocsc-a/mock-1.v2.json": mock1Json as unknown as KeyedPack,
};

/**
 * Writes one catalog version with its packs (keyed and public copies), and makes it the live
 * version unless `current` is false. Packs not given are expected to be in the bucket already.
 */
export async function putContent(
	bucket: R2Bucket,
	catalog: Catalog,
	packs: Readonly<Record<string, KeyedPack>>,
	{ current = true }: { current?: boolean } = {},
): Promise<void> {
	for (const path of catalogPackPaths(catalog)) {
		const pack = packs[path];
		if (!pack) continue;
		await bucket.put(keyedPackKey(path), JSON.stringify(pack));
		await bucket.put(publicPackKey(path), publicPackJson(pack));
	}
	await bucket.put(catalogKey(catalog.version), JSON.stringify(catalog));
	if (current) {
		// The live version, appended to the releases the bucket's pointer already lists (as a publish does).
		const previous = await (await bucket.get(CURRENT_CATALOG_KEY))?.json<CurrentCatalog>();
		const released = [...new Set([...(previous?.released ?? []), catalog.version])].sort((a, b) => a - b);
		const pointer: CurrentCatalog = { version: catalog.version, publishedAt: new Date().toISOString(), released };
		await bucket.put(CURRENT_CATALOG_KEY, JSON.stringify(pointer));
	}
}

/** Forgets every cached bucket object: the isolate's memory and the Cache API copies. */
export async function clearCaches(): Promise<void> {
	clearContentCache();
}

/** Empties the bucket (tests of an empty or broken bucket). */
export async function emptyBucket(bucket: R2Bucket): Promise<void> {
	let cursor: string | undefined;
	do {
		const page = await bucket.list({ cursor });
		if (page.objects.length) await bucket.delete(page.objects.map((o) => o.key));
		cursor = page.truncated ? page.cursor : undefined;
	} while (cursor);
}
