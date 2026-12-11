import * as migration_20261211_111052_init from './20261211_111052_init';

export const migrations = [
  {
    up: migration_20261211_111052_init.up,
    down: migration_20261211_111052_init.down,
    name: '20261211_111052_init'
  },
];
