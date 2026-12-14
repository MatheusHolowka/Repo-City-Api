import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { AuthenticationStorage } from '@nestjs/authentication';
import type {
  OidcStateStore,
  OidcTransaction,
  SessionRecord,
  SessionStore,
} from '@nestjs/authentication';
import { and, asc, eq, inArray, lt, lte } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { authOidcStates, authSessions } from '../database/schema.js';

/** Most OIDC logins in progress kept at once: anyone can start one. */
const DEFAULT_MAX_PENDING_LOGINS = 10_000;

type SessionRow = typeof authSessions.$inferSelect;
type OidcStateRow = typeof authOidcStates.$inferSelect;

/** The SQL implementation of the two stores this app's sign-in needs. */
export class DrizzleAuthStore implements SessionStore, OidcStateStore {
  constructor(
    private readonly db: Database,
    private readonly maxPendingLogins = DEFAULT_MAX_PENDING_LOGINS,
  ) {}

  async getSession(id: string): Promise<SessionRecord | undefined> {
    const [row] = await this.db
      .select()
      .from(authSessions)
      .where(eq(authSessions.id, id))
      .limit(1);
    return row ? toSessionRecord(row) : undefined;
  }

  async createSession(record: SessionRecord): Promise<void> {
    await this.db.insert(authSessions).values({
      id: record.id,
      userId: record.userId,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
      lastActiveAt: record.lastActiveAt,
      mfa: record.mfa ?? null,
      metadataJson: record.metadata ? JSON.stringify(record.metadata) : null,
    });
    await this.db
      .delete(authSessions)
      .where(lte(authSessions.expiresAt, record.createdAt));
  }

  async touchSession(id: string, lastActiveAt: Date): Promise<void> {
    await this.db
      .update(authSessions)
      .set({ lastActiveAt })
      .where(
        and(
          eq(authSessions.id, id),
          lt(authSessions.lastActiveAt, lastActiveAt),
        ),
      );
  }

  async deleteSession(id: string): Promise<boolean> {
    const deleted = await this.db
      .delete(authSessions)
      .where(eq(authSessions.id, id))
      .returning({ id: authSessions.id });
    return deleted.length > 0;
  }

  async listUserSessions(userId: string): Promise<SessionRecord[]> {
    const rows = await this.db
      .select()
      .from(authSessions)
      .where(eq(authSessions.userId, userId));
    return rows.map(toSessionRecord);
  }

  async deleteUserSessions(userId: string): Promise<void> {
    await this.db.delete(authSessions).where(eq(authSessions.userId, userId));
  }

  async saveOidcState(transaction: OidcTransaction): Promise<void> {
    await this.db.insert(authOidcStates).values({
      state: transaction.state,
      provider: transaction.provider,
      nonce: transaction.nonce ?? null,
      codeVerifier: transaction.codeVerifier,
      redirectTo: transaction.redirectTo ?? null,
      linkJson: transaction.link ? JSON.stringify(transaction.link) : null,
      createdAt: transaction.createdAt,
      expiresAt: transaction.expiresAt,
    });
    await this.db
      .delete(authOidcStates)
      .where(lte(authOidcStates.expiresAt, transaction.createdAt));
    // Past the cap, drop the logins that expire first.
    const pending = await this.db.$count(authOidcStates);
    const overflow = pending - this.maxPendingLogins;
    if (overflow > 0) {
      const oldest = this.db
        .select({ state: authOidcStates.state })
        .from(authOidcStates)
        .orderBy(asc(authOidcStates.expiresAt))
        .limit(overflow);
      await this.db
        .delete(authOidcStates)
        .where(inArray(authOidcStates.state, oldest));
    }
  }

  async consumeOidcState(state: string): Promise<OidcTransaction | undefined> {
    const [row] = await this.db
      .delete(authOidcStates)
      .where(eq(authOidcStates.state, state))
      .returning();
    return row ? toOidcTransaction(row) : undefined;
  }
}

/** Registers the SQL stores with @nestjs/authentication. */
@Injectable()
export class DrizzleAuthStoreProvider extends DrizzleAuthStore {
  constructor(@InjectDrizzle() db: Database, storage: AuthenticationStorage) {
    super(db);
    storage.registerSource({ sessions: this, oidcStates: this });
  }
}

function toSessionRecord(row: SessionRow): SessionRecord {
  return {
    id: row.id,
    userId: row.userId,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    lastActiveAt: row.lastActiveAt,
    ...(row.mfa ? { mfa: row.mfa } : {}),
    ...(row.metadataJson
      ? { metadata: JSON.parse(row.metadataJson) as Record<string, unknown> }
      : {}),
  };
}

function toOidcTransaction(row: OidcStateRow): OidcTransaction {
  return {
    state: row.state,
    provider: row.provider,
    codeVerifier: row.codeVerifier,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    ...(row.nonce ? { nonce: row.nonce } : {}),
    ...(row.redirectTo ? { redirectTo: row.redirectTo } : {}),
    ...(row.linkJson
      ? { link: JSON.parse(row.linkJson) as OidcTransaction['link'] }
      : {}),
  };
}
