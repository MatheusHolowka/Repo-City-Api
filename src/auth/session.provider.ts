import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  SessionCookieProvider,
} from '@nestjs/authentication';
import type { SessionRecord } from '@nestjs/authentication';
import type { AppUser } from './auth.types.js';
import { UsersRepository } from './users.repository.js';

/** Authenticates requests by the `__Host-sid` session cookie, loading the user every time. */
@Injectable()
export class SessionAuth extends SessionCookieProvider<AppUser> {
  constructor(
    private readonly users: UsersRepository,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this, { order: 1 });
  }

  protected async validate(session: SessionRecord): Promise<AppUser | null> {
    const id = Number(session.userId);
    return Number.isSafeInteger(id)
      ? ((await this.users.findById(id)) ?? null)
      : null;
  }
}
