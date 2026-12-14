import { Injectable, UnauthorizedException } from '@nestjs/common';
import { TokenCryptoService } from './token-crypto.service.js';
import { UsersRepository } from './users.repository.js';

/** The decrypted GitHub access token of a user, for server-side API calls only. */
@Injectable()
export class UserTokenService {
  constructor(
    private readonly users: UsersRepository,
    private readonly crypto: TokenCryptoService,
  ) {}

  async getAccessToken(userId: number): Promise<string> {
    const encrypted = await this.users.findEncryptedToken(userId);
    if (!encrypted)
      throw new UnauthorizedException(
        'GitHub connection not found: sign in again',
      );
    try {
      return this.crypto.decrypt(encrypted);
    } catch {
      throw new UnauthorizedException(
        'GitHub connection is no longer readable: sign in again',
      );
    }
  }
}
