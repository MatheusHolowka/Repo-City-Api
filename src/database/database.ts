import type { LibSQLDatabase } from 'drizzle-orm/libsql';
import type { relations } from './relations.js';

export type Database = LibSQLDatabase<typeof relations>;

/** Drizzle wraps the driver's error: walk the causes. */
export function isUniqueViolation(error: unknown): boolean {
  for (
    let e = error as
      { code?: string; rawCode?: number; cause?: unknown } | undefined;
    e;
    e = e.cause as typeof e
  ) {
    if (
      e.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
      e.rawCode === 2067 ||
      e.rawCode === 1555 ||
      e.code === '23505'
    ) {
      return true;
    }
  }
  return false;
}
