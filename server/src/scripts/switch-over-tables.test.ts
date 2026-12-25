import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import * as schema from '../db/schema';
import { KEPT_TABLES, PARTLY_KEPT_TABLES, WIPED_TABLES } from './switch-over-tables';

const tables = Object.values(schema as Record<string, unknown>).filter((value): value is PgTable => value instanceof PgTable);
const configs = tables.map((table) => getTableConfig(table));
const partlyKept = PARTLY_KEPT_TABLES.map((entry) => entry.table);

describe('switch-over tables', () => {
  it('decides for every table in the schema whether the switch-over keeps or wipes it', () => {
    const decided = [...KEPT_TABLES, ...partlyKept, ...WIPED_TABLES].sort();
    expect(decided).toEqual([...new Set(configs.map((config) => config.name))].sort());
  });

  it('never keeps a table that points at a wiped one', () => {
    const wiped = new Set<string>(WIPED_TABLES);
    const kept = new Set<string>([...KEPT_TABLES, ...partlyKept]);
    const broken = configs
      .filter((config) => kept.has(config.name))
      .flatMap((config) =>
        config.foreignKeys
          .map((key) => getTableConfig(key.reference().foreignTable).name)
          .filter((target) => wiped.has(target))
          .map((target) => `${config.name} -> ${target}`),
      );
    expect(broken).toEqual([]);
  });
});
