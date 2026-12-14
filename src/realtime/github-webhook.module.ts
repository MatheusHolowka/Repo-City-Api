import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { WebhooksModule } from '@nestjs/webhooks';
import type { Env } from '../config/env.js';
import { GithubWebhookController } from './github-webhook.controller.js';
import { RealtimeModule } from './realtime.module.js';

/** Registered only when GITHUB_WEBHOOK_SECRET is set (see AppModule). */
@Module({
  imports: [
    RealtimeModule,
    WebhooksModule.forRootAsync({
      outgoing: false,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        receivers: {
          github: {
            scheme: 'github',
            secret: config.get('GITHUB_WEBHOOK_SECRET', { infer: true })!,
            // Syncs are idempotent: a replayed delivery only re-reads GitHub.
            dedupe: false,
          },
        },
      }),
    }),
  ],
  controllers: [GithubWebhookController],
})
export class GithubWebhookModule {}
