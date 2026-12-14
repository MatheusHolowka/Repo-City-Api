import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DrizzleModule } from '@nestjs/drizzle';
import { ConfigService } from '@nestjs/config';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import type { Env } from '../config/env.js';
import { relations } from './relations.js';

export const MIGRATIONS_FOLDER = resolve(import.meta.dirname, '../../drizzle');

/** Creates the parent folder of a `file:` database, which SQLite won't do. */
export function ensureDatabaseFolder(url: string): void {
  if (!url.startsWith('file:')) return;
  const path = url.slice('file:'.length);
  if (path === ':memory:') return;
  mkdirSync(dirname(resolve(path)), { recursive: true });
}

export async function openDatabase(url: string, authToken?: string) {
  ensureDatabaseFolder(url);
  const db = drizzle({ connection: { url, authToken }, relations });
  await db.run(sql`PRAGMA foreign_keys = ON`);
  if (url.startsWith('file:')) await db.run(sql`PRAGMA journal_mode = WAL`);
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  return db;
}

export const DatabaseModule = DrizzleModule.forRootAsync({
  inject: [ConfigService],
  useFactory: async (config: ConfigService<Env, true>) => ({
    db: await openDatabase(
      config.get('DATABASE_URL', { infer: true }),
      config.get('DATABASE_AUTH_TOKEN', { infer: true }),
    ),
  }),
});
