/** Synthetic pack templates preserve the initial release IDs, question order and metadata. */
import type { KeyedPack } from '@beeready/shared'

import analyticJson from '../../../../content/fixture/packs/ocsc-a/analytic.v2.json'
import civilJson from '../../../../content/fixture/packs/ocsc-a/civil.v2.json'
import englishJson from '../../../../content/fixture/packs/ocsc-a/english.v2.json'
import mock1Json from '../../../../content/fixture/packs/ocsc-a/mock-1.v2.json'

export const SOURCE_PACKS: Readonly<Record<string, KeyedPack>> = {
  '/packs/ocsc-a/analytic.v2.json': analyticJson as unknown as KeyedPack,
  '/packs/ocsc-a/civil.v2.json': civilJson as unknown as KeyedPack,
  '/packs/ocsc-a/english.v2.json': englishJson as unknown as KeyedPack,
  '/packs/ocsc-a/mock-1.v2.json': mock1Json as unknown as KeyedPack,
}
