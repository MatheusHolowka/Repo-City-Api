import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { DrizzleAuthStoreProvider } from './drizzle-auth.store.js';
import { GithubAccountResolver } from './github-account.resolver.js';
import { SessionAuth } from './session.provider.js';
import { TokenCryptoService } from './token-crypto.service.js';
import { UserTokenService } from './user-token.service.js';
import { UsersRepository } from './users.repository.js';

@Module({
  controllers: [AuthController],
  providers: [
    DrizzleAuthStoreProvider,
    GithubAccountResolver,
    SessionAuth,
    TokenCryptoService,
    UserTokenService,
    UsersRepository,
  ],
  exports: [UserTokenService],
})
export class AuthModule {}
