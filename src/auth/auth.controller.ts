import {
  Controller,
  Get,
  HttpCode,
  Logger,
  Post,
  Query,
  Redirect,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  Authenticate,
  CurrentUser,
  OidcService,
  Public,
  SignInService,
} from '@nestjs/authentication';
import type { OidcRedirect } from '@nestjs/authentication';
import type { Env } from '../config/env.js';
import type { AppUser } from './auth.types.js';

const PROVIDER = 'github';

@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly oidc: OidcService,
    private readonly signIn: SignInService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Starts the GitHub OAuth flow: state + PKCE kept server-side, browser sent to GitHub. */
  @Public()
  @Get('github')
  @Redirect()
  login(): Promise<OidcRedirect> {
    return this.oidc.start(PROVIDER);
  }

  /** GitHub sends the browser back here; on success the session cookie is set. */
  @Public()
  @Get('github/callback')
  @Redirect()
  async callback(
    @Query() query: Record<string, string>,
  ): Promise<{ url: string }> {
    try {
      return await this.oidc.finish(PROVIDER, query);
    } catch (error) {
      const reason =
        typeof query['error'] === 'string' ? query['error'] : 'oauth_failed';
      this.logger.warn(
        `GitHub sign-in failed (${reason}): ${error instanceof Error ? error.message : String(error)}`,
      );
      const url = new URL(
        '/login',
        this.config.get('FRONTEND_URL', { infer: true }),
      );
      url.searchParams.set('error', reason);
      return { url: url.toString() };
    }
  }

  @Get('me')
  me(@CurrentUser() user: AppUser): AppUser {
    return user;
  }

  @Authenticate({ optional: true })
  @Post('logout')
  @HttpCode(204)
  async logout(): Promise<void> {
    await this.signIn.signOut();
  }
}
