import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import {
  StandardSchemaValidationPipe,
  type INestApplication,
} from '@nestjs/common';
import { SessionService } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module.js';
import { TokenCryptoService } from '../src/auth/token-crypto.service.js';
import { UsersRepository } from '../src/auth/users.repository.js';
import { GithubMetricsService } from '../src/github/github-metrics.service.js';
import type { RepoMetrics } from '../src/github/github.types.js';
import { RepoMonitorService } from '../src/realtime/repo-monitor.service.js';

const WEBHOOK_SECRET = 'e2e-webhook-secret';

function metrics(overrides: Partial<RepoMetrics> = {}): RepoMetrics {
  return {
    githubRepoId: 501,
    ownerLogin: 'alice',
    repoName: 'live',
    fullName: 'alice/live',
    description: null,
    htmlUrl: 'https://github.com/alice/live',
    isPrivate: false,
    isFork: false,
    viewerCanBuild: true,
    defaultBranch: 'main',
    primaryLanguage: 'TypeScript',
    primaryLanguageColor: null,
    codeBytes: 3_400,
    estimatedLines: 100,
    commitsCount: 5,
    recentCommitsCount: 5,
    contributorsCount: 1,
    topContributors: [],
    forksCount: 0,
    starsCount: 0,
    openPrsCount: 0,
    openIssuesCount: 0,
    latestReleaseTag: null,
    lastCommit: {
      sha: 'live-1',
      message: 'chore: init',
      authorLogin: 'alice',
      authorName: 'Alice',
      authorAvatar: null,
      committedAt: new Date('2026-12-14T00:00:00Z'),
    },
    lastPushAt: new Date('2026-12-14T00:00:00Z'),
    ...overrides,
  };
}

interface SseMessage {
  event: string;
  data: unknown;
}

/** Reads an SSE response message by message. */
class SseReader {
  private buffer = '';
  private readonly decoder = new TextDecoder();
  private done = false;

  constructor(
    private readonly reader: ReadableStreamDefaultReader<Uint8Array>,
  ) {}

  /** The next message other than heartbeats, or null once the server ended the stream. */
  async next(timeoutMs = 3_000): Promise<SseMessage | null> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const boundary = this.buffer.indexOf('\n\n');
      if (boundary >= 0) {
        const raw = this.buffer.slice(0, boundary);
        this.buffer = this.buffer.slice(boundary + 2);
        const message = parse(raw);
        if (message && message.event !== 'ping') return message;
        continue;
      }
      if (this.done) return null;
      const remaining = deadline - Date.now();
      if (remaining <= 0)
        throw new Error('timed out waiting for an SSE message');
      const chunk = await Promise.race([
        this.reader.read(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('timed out')), remaining),
        ),
      ]);
      if (chunk.done) this.done = true;
      else this.buffer += this.decoder.decode(chunk.value, { stream: true });
    }
  }

  /** Closes the connection, as a browser tab would. */
  async cancel(): Promise<void> {
    await this.reader.cancel();
  }

  async until(event: string): Promise<SseMessage> {
    for (;;) {
      const message = await this.next();
      if (!message) throw new Error(`stream ended before "${event}"`);
      if (message.event === event) return message;
    }
  }
}

function parse(raw: string): SseMessage | null {
  let event = 'message';
  const data: string[] = [];
  for (const line of raw.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
  }
  if (data.length === 0) return null;
  const text = data.join('\n');
  try {
    return { event, data: JSON.parse(text) as unknown };
  } catch {
    return { event, data: text };
  }
}

describe('Real-time city (e2e)', () => {
  let app: INestApplication;
  let base: string;
  const collect = vi.fn<GithubMetricsService['collect']>();
  let alice: string;
  let bob: string;

  const api = (path: string, init: RequestInit & { cookie?: string } = {}) =>
    fetch(`${base}${path}`, {
      ...init,
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost:4200',
        ...(init.cookie ? { cookie: init.cookie } : {}),
        ...(init.headers as Record<string, string> | undefined),
      },
    });

  const openStream = async (cookie?: string) => {
    const response = await api('/api/city/stream', { cookie });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/text\/event-stream/);
    return new SseReader(response.body!.getReader());
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GithubMetricsService)
      .useValue({ collect, listUserRepos: vi.fn().mockResolvedValue([]) })
      .compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    app.enableShutdownHooks();
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;

    const users = app.get(UsersRepository);
    const crypto = app.get(TokenCryptoService);
    const sessions = app.get(SessionService);
    const signIn = async (githubId: number, username: string) => {
      const user = await users.upsertFromGithub({
        githubId,
        username,
        displayName: null,
        avatarUrl: null,
        encryptedAccessToken: crypto.encrypt(`gho_${username}`),
      });
      return (await sessions.create(String(user.id))).cookie.split(';')[0];
    };
    alice = await signIn(11, 'alice');
    bob = await signIn(12, 'bob');
  });

  afterAll(async () => {
    await app.close();
  });

  it('broadcasts a new building and its commits to every occupant, live', async () => {
    const bobStream = await openStream(bob);
    expect((await bobStream.next())?.event).toBe('ready');
    // A visitor who is only peeking watches the same city.
    const visitorStream = await openStream();
    expect((await visitorStream.next())?.event).toBe('ready');

    collect.mockResolvedValueOnce(metrics());
    const created = await api('/api/city/plots', {
      method: 'POST',
      cookie: alice,
      body: JSON.stringify({ fullName: 'alice/live' }),
    });
    expect(created.status).toBe(201);
    const { plot } = (await created.json()) as { plot: { id: number } };

    expect(await bobStream.until('plot')).toMatchObject({
      data: {
        reason: 'created',
        plot: { id: plot.id, fullName: 'alice/live', isMine: false },
      },
    });
    expect(await bobStream.until('activity')).toMatchObject({
      data: { type: 'plot_created', actorLogin: 'alice', plotId: plot.id },
    });
    expect(await visitorStream.until('plot')).toMatchObject({
      data: { plot: { id: plot.id, fullName: 'alice/live', isMine: false } },
    });
    await visitorStream.cancel();

    collect.mockResolvedValueOnce(
      metrics({
        commitsCount: 8,
        lastCommit: {
          ...metrics().lastCommit!,
          sha: 'live-2',
          message: 'feat: guindaste',
        },
      }),
    );
    expect(
      (
        await api(`/api/city/plots/${plot.id}/sync`, {
          method: 'POST',
          cookie: alice,
        })
      ).status,
    ).toBe(200);

    expect(await bobStream.until('plot')).toMatchObject({
      data: { reason: 'synced', plot: { id: plot.id } },
    });
    expect(await bobStream.until('activity')).toMatchObject({
      data: { type: 'commit_burst', summary: '+3 commits · "feat: guindaste"' },
    });
  });

  it('broadcasts a demolition', async () => {
    const stream = await openStream(bob);
    await stream.until('ready');
    const { plots } = (await (
      await api('/api/city', { cookie: alice })
    ).json()) as {
      plots: { id: number; fullName: string; grid: { x: number; y: number } }[];
    };

    expect(
      (
        await api(`/api/city/plots/${plots[0].id}`, {
          method: 'DELETE',
          cookie: alice,
        })
      ).status,
    ).toBe(204);
    // With the crater it leaves, so every viewer can mark the spot.
    expect(await stream.until('plot_removed')).toEqual({
      event: 'plot_removed',
      data: {
        plotId: plots[0].id,
        ruin: expect.objectContaining({
          fullName: plots[0].fullName,
          builderUsername: 'alice',
          grid: plots[0].grid,
        }),
      },
    });
  });

  it('ends the stream when its session signs out', async () => {
    const stream = await openStream(bob);
    await stream.until('ready');
    expect(
      (await api('/api/auth/logout', { method: 'POST', cookie: bob })).status,
    ).toBe(204);
    await expect(stream.next()).resolves.toBeNull();
  });

  describe('GitHub webhook', () => {
    const deliver = (
      event: string,
      payload: unknown,
      secret = WEBHOOK_SECRET,
    ) => {
      const body = JSON.stringify(payload);
      const signature = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
      return fetch(`${base}/api/webhooks/github`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-github-event': event,
          'x-github-delivery': `delivery-${Math.random()}`,
          'x-hub-signature-256': signature,
        },
        body,
      });
    };

    it('answers the ping GitHub sends when the hook is created', async () => {
      const response = await deliver('ping', {
        zen: 'Keep it logically awesome.',
      });
      expect(response.status).toBe(202);
      expect(await response.json()).toEqual({ status: 'pong' });
    });

    it('refuses a delivery signed with another secret', async () => {
      const response = await deliver(
        'push',
        { repository: { id: 501 } },
        'wrong-secret',
      );
      expect(response.status).toBe(401);
    });

    it('queues a sync for a push to the default branch, and ignores other branches', async () => {
      const requestSync = vi
        .spyOn(app.get(RepoMonitorService), 'requestSync')
        .mockImplementation(() => undefined);

      const pushed = await deliver('push', {
        ref: 'refs/heads/main',
        repository: { id: 501, default_branch: 'main' },
      });
      expect(pushed.status).toBe(202);
      expect(await pushed.json()).toEqual({ status: 'accepted' });
      expect(requestSync).toHaveBeenCalledWith(501, 'push');

      const feature = await deliver('push', {
        ref: 'refs/heads/feature',
        repository: { id: 501, default_branch: 'main' },
      });
      expect(await feature.json()).toEqual({
        status: 'ignored',
        reason: 'push to another branch',
      });
      expect(requestSync).toHaveBeenCalledOnce();
    });
  });
});
