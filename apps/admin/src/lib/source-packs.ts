/**
 * The current source packs (content/packs, with the answer key) of the catalog's subjects and mock
 * exams, keyed by catalog path. Server only: GET /api/export uses them to keep each pack's id and
 * title and to number the next version. `export:packs` rewrites these imports when it writes a new version, and
 * test/export.test.ts fails if they stop matching the catalog.
 */
import type { KeyedPack } from '@beeready/shared'

import analyticJson from '../../../../content/packs/ocsc-a/analytic.v2.json'
import civilJson from '../../../../content/packs/ocsc-a/civil.v2.json'
import englishJson from '../../../../content/packs/ocsc-a/english.v2.json'
import mock1Json from '../../../../content/packs/ocsc-a/mock-1.v2.json'

export const SOURCE_PACKS: Readonly<Record<string, KeyedPack>> = {
  '/packs/ocsc-a/analytic.v2.json': analyticJson as unknown as KeyedPack,
  '/packs/ocsc-a/civil.v2.json': civilJson as unknown as KeyedPack,
  '/packs/ocsc-a/english.v2.json': englishJson as unknown as KeyedPack,
  '/packs/ocsc-a/mock-1.v2.json': mock1Json as unknown as KeyedPack,
}
