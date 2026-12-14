import { Controller, Headers, HttpCode, Post } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { VerifyWebhook, WebhookPayload } from '@nestjs/webhooks';
import { RepoMonitorService } from './repo-monitor.service.js';

/** GitHub events that can change a plot. */
export const RELEVANT_EVENTS = new Set([
  'push',
  'pull_request',
  'release',
  'star',
  'fork',
  'create',
  'delete',
]);

interface GithubWebhookPayload {
  ref?: string;
  zen?: string;
  repository?: { id?: number; default_branch?: string };
}

export type WebhookAnswer =
  | { status: 'pong' }
  | { status: 'accepted' }
  | { status: 'ignored'; reason: string };

/**
 * Optional instant updates: GitHub signs each delivery (X-Hub-Signature-256,
 * HMAC-SHA256 of the raw body with GITHUB_WEBHOOK_SECRET); a bad signature is
 * a 401 before this handler runs. The sync itself happens shortly after,
 * coalesced per repository, so GitHub gets its answer at once.
 */
@Public()
@Controller('webhooks')
export class GithubWebhookController {
  constructor(private readonly monitor: RepoMonitorService) {}

  @Post('github')
  @HttpCode(202)
  @VerifyWebhook('github')
  receive(
    @Headers('x-github-event') event: string | undefined,
    @WebhookPayload() payload: GithubWebhookPayload,
  ): WebhookAnswer {
    if (event === 'ping') return { status: 'pong' };
    if (!event || !RELEVANT_EVENTS.has(event))
      return { status: 'ignored', reason: `event ${event ?? 'missing'}` };

    const repoId = payload.repository?.id;
    if (typeof repoId !== 'number')
      return { status: 'ignored', reason: 'no repository' };

    const defaultBranch = payload.repository?.default_branch;
    if (
      event === 'push' &&
      defaultBranch &&
      payload.ref !== `refs/heads/${defaultBranch}`
    ) {
      return { status: 'ignored', reason: 'push to another branch' };
    }

    this.monitor.requestSync(repoId, event);
    return { status: 'accepted' };
  }
}
