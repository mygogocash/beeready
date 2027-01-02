import * as migration_20261211_111052_init from './20261211_111052_init';
import * as migration_20261211_124452_roles from './20261211_124452_roles';
import * as migration_20261212_024414_question_mock from './20261212_024414_question_mock';
import * as migration_20261213_120000_question_locks from './20261213_120000_question_locks';
import * as migration_20261213_160000_write_locks from './20261213_160000_write_locks';
import * as migration_20261216_040000_lessons_sets from './20261216_040000_lessons_sets';
import * as migration_20261216_050000_kru_settings from './20261216_050000_kru_settings';
import * as migration_20261219_000000_sprint1_hardening from './20261219_000000_sprint1_hardening';
import * as migration_20261224_000000_questions_stem_hash from './20261224_000000_questions_stem_hash';
import * as migration_20270102_000000_questions_composite_indexes from './20270102_000000_questions_composite_indexes';

export const migrations = [
  {
    up: migration_20261211_111052_init.up,
    down: migration_20261211_111052_init.down,
    name: '20261211_111052_init',
  },
  {
    up: migration_20261211_124452_roles.up,
    down: migration_20261211_124452_roles.down,
    name: '20261211_124452_roles',
  },
  {
    up: migration_20261212_024414_question_mock.up,
    down: migration_20261212_024414_question_mock.down,
    name: '20261212_024414_question_mock'
  },
  {
    up: migration_20261213_120000_question_locks.up,
    down: migration_20261213_120000_question_locks.down,
    name: '20261213_120000_question_locks',
  },
  {
    up: migration_20261213_160000_write_locks.up,
    down: migration_20261213_160000_write_locks.down,
    name: '20261213_160000_write_locks',
  },
  {
    up: migration_20261216_040000_lessons_sets.up,
    down: migration_20261216_040000_lessons_sets.down,
    name: '20261216_040000_lessons_sets',
  },
  {
    up: migration_20261216_050000_kru_settings.up,
    down: migration_20261216_050000_kru_settings.down,
    name: '20261216_050000_kru_settings',
  },
  {
    up: migration_20261219_000000_sprint1_hardening.up,
    down: migration_20261219_000000_sprint1_hardening.down,
    name: '20261219_000000_sprint1_hardening',
  },
  {
    up: migration_20261224_000000_questions_stem_hash.up,
    down: migration_20261224_000000_questions_stem_hash.down,
    name: '20261224_000000_questions_stem_hash',
  },
  {
    up: migration_20270102_000000_questions_composite_indexes.up,
    down: migration_20270102_000000_questions_composite_indexes.down,
    name: '20270102_000000_questions_composite_indexes',
  },
];
