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

/**
 * SHA-256 (hex) of each keyed pack of the original release, catalog v2, as the publisher writes it
 * (`JSON.stringify(pack)`). Computed from content/packs/ocsc-a/*.v2.json at cb62238, the last commit
 * that bundled the question bank. Browsers saved mock exams on these packs and the pre-R2 Worker
 * scored with them, and both legacy requests and resumed sessions use v2 again after the move, so
 * the first release must reproduce these packs byte for byte. Each digest covers the explanations,
 * which are never public, so it does not reveal an answer.
 */
export const INITIAL_RELEASE_SHA256: Readonly<Record<string, string>> = {
  '/packs/ocsc-a/analytic.v2.json': 'bc92c9f13dd6e8d9dd2c072f8749d2f8cae9972ea110e1b273a21651d367121d',
  '/packs/ocsc-a/civil.v2.json': '2702d584a6b9df369b3770a2a903fab27a85bba45e994c98e9943c81b8b18b3c',
  '/packs/ocsc-a/english.v2.json': 'acf6447e5879624257b55d63647a01547f8ca4214a0bbe0ab12e8e024753b00d',
  '/packs/ocsc-a/mock-1.v2.json': 'c3c029bdc0d437c7c687ce27523f911cdf03e3bb7564de7db84ed8a75f037708',
}
