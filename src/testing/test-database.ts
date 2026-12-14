import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../database/database.module.js';

/** A fresh, migrated SQLite file database for one test. */
export async function createTestDatabase() {
  const dir = mkdtempSync(join(tmpdir(), 'repocity-test-'));
  return openDatabase(`file:${join(dir, 'test.db').replaceAll('\\', '/')}`);
}
