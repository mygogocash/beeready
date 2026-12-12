import * as migration_20261211_111052_init from './20261211_111052_init';
import * as migration_20261211_124452_roles from './20261211_124452_roles';
import * as migration_20261212_024414_question_mock from './20261212_024414_question_mock';
import * as migration_20261212_032110_question_reports from './20261212_032110_question_reports';
import * as migration_20261212_060111_question_report_revision from './20261212_060111_question_report_revision';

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
    name: '20261212_024414_question_mock',
  },
  {
    up: migration_20261212_032110_question_reports.up,
    down: migration_20261212_032110_question_reports.down,
    name: '20261212_032110_question_reports',
  },
  {
    up: migration_20261212_060111_question_report_revision.up,
    down: migration_20261212_060111_question_report_revision.down,
    name: '20261212_060111_question_report_revision'
  },
];
