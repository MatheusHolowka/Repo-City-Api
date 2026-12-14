import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq, sql } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { users, type UserRow } from '../database/schema.js';
import type { AppUser } from './auth.types.js';

export interface GithubIdentity {
  githubId: number;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  encryptedAccessToken: string;
}

@Injectable()
export class UsersRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Creates the user on first sign-in, refreshes profile and token on the next ones. */
  async upsertFromGithub(identity: GithubIdentity): Promise<AppUser> {
    const [row] = await this.db
      .insert(users)
      .values(identity)
      .onConflictDoUpdate({
        target: users.githubId,
        set: {
          username: identity.username,
          displayName: identity.displayName,
          avatarUrl: identity.avatarUrl,
          encryptedAccessToken: identity.encryptedAccessToken,
          updatedAt: sql`(unixepoch() * 1000)`,
        },
      })
      .returning();
    return toAppUser(row);
  }

  async findById(id: number): Promise<AppUser | undefined> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    return row ? toAppUser(row) : undefined;
  }

  async findEncryptedToken(id: number): Promise<string | undefined> {
    const [row] = await this.db
      .select({ token: users.encryptedAccessToken })
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    return row?.token;
  }
}

export function toAppUser(row: UserRow): AppUser {
  return {
    id: row.id,
    githubId: row.githubId,
    username: row.username,
    displayName: row.displayName,
    avatarUrl: row.avatarUrl,
  };
}
