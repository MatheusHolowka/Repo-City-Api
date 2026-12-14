import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  OidcAccountResolver,
} from '@nestjs/authentication';
import type { OAuthTokens, OidcProfile } from '@nestjs/authentication';
import { TokenCryptoService } from './token-crypto.service.js';
import { UsersRepository } from './users.repository.js';

/**
 * Maps a GitHub sign-in to a local user, by GitHub's numeric id (never by
 * email), and keeps the user's access token, encrypted, for the GitHub API.
 */
@Injectable()
export class GithubAccountResolver extends OidcAccountResolver {
  constructor(
    private readonly users: UsersRepository,
    private readonly crypto: TokenCryptoService,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerHandler('oidc', this);
  }

  async resolveUser(profile: OidcProfile, tokens: OAuthTokens) {
    if (profile.provider !== 'github') return null;
    const githubId = Number(profile.subject);
    const login = profile.claims['login'];
    if (!Number.isSafeInteger(githubId) || typeof login !== 'string')
      return null;

    const user = await this.users.upsertFromGithub({
      githubId,
      username: login,
      displayName:
        typeof profile.claims['name'] === 'string'
          ? profile.claims['name']
          : null,
      avatarUrl: profile.picture ?? null,
      encryptedAccessToken: this.crypto.encrypt(tokens.accessToken),
    });
    return { id: String(user.id) };
  }
}
