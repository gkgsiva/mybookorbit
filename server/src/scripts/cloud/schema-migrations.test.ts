import { mkdir, mkdtemp, readFile, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

import { rewriteMigrationsForSchema } from './schema-migrations';

describe('rewriteMigrationsForSchema', () => {
  it('points public references at the schema and leaves the shared unaccent function alone', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'migrations-src-'));
    await mkdir(join(folder, 'meta'));
    await writeFile(join(folder, 'meta', '_journal.json'), '{"entries":[]}');
    await writeFile(
      join(folder, '0000_a.sql'),
      'ALTER TABLE "books" ADD CONSTRAINT "fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id");\n' +
        'CREATE INDEX "i" ON "authors" USING gin (public.bookorbit_unaccent("name") gin_trgm_ops);',
    );

    const target = await rewriteMigrationsForSchema(folder, 'bookorbit');
    const sql = await readFile(join(target, '0000_a.sql'), 'utf8');
    expect(sql).toContain('REFERENCES "bookorbit"."users"("id")');
    expect(sql).toContain('public.bookorbit_unaccent("name")');
    expect(await readFile(join(target, 'meta', '_journal.json'), 'utf8')).toBe('{"entries":[]}');
    expect(await readFile(join(folder, '0000_a.sql'), 'utf8')).toContain('"public"."users"');
  });
});
