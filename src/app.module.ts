import { Module } from '@nestjs/common';
import { ConditionalModule, ConfigModule, ConfigService } from '@nestjs/config';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { AuthenticationModule, github } from '@nestjs/authentication';
import { AuthModule } from './auth/auth.module.js';
import { CityModule } from './city/city.module.js';
import { validateEnv, type Env } from './config/env.js';
import { DatabaseModule } from './database/database.module.js';
import { GithubModule } from './github/github.module.js';
import { GithubWebhookModule } from './realtime/github-webhook.module.js';
import { RealtimeModule } from './realtime/realtime.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateEnv,
    }),
    DatabaseModule,
    EventEmitterModule.forRoot(),
    ScheduleModule.forRoot(),
    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const frontendUrl = config.get('FRONTEND_URL', { infer: true });
        return {
          session: {
            absoluteTtl: '30d',
            idleTtl: '7d',
            trustedOrigins: [frontendUrl],
          },
          oidc: {
            callbackUrl: config.get('GITHUB_CALLBACK_URL', { infer: true }),
            redirectAfterLogin: new URL('/city', frontendUrl).toString(),
            providers: {
              github: {
                ...github({
                  clientId: config.get('GITHUB_CLIENT_ID', { infer: true }),
                  clientSecret: config.get('GITHUB_CLIENT_SECRET', {
                    infer: true,
                  }),
                }),
                scopes: config
                  .get('GITHUB_OAUTH_SCOPES', { infer: true })
                  .split(/\s+/)
                  .filter(Boolean),
              },
            },
          },
        };
      },
    }),
    AuthModule,
    GithubModule,
    CityModule,
    RealtimeModule,
    ConditionalModule.registerWhen(GithubWebhookModule, (env) =>
      Boolean(env['GITHUB_WEBHOOK_SECRET']),
    ),
  ],
})
export class AppModule {}
