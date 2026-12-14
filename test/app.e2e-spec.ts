import {
  StandardSchemaValidationPipe,
  type INestApplication,
} from '@nestjs/common';
import { SessionService } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { TokenCryptoService } from '../src/auth/token-crypto.service.js';
import { UsersRepository } from '../src/auth/users.repository.js';
import { GithubMetricsService } from '../src/github/github-metrics.service.js';
import type { RepoMetrics } from '../src/github/github.types.js';

function metrics(overrides: Partial<RepoMetrics> = {}): RepoMetrics {
  return {
    githubRepoId: 101,
    ownerLogin: 'alice',
    repoName: 'tiny',
    fullName: 'alice/tiny',
    description: 'A real repo',
    htmlUrl: 'https://github.com/alice/tiny',
    isPrivate: false,
    isFork: false,
    viewerCanBuild: true,
    defaultBranch: 'main',
    primaryLanguage: 'TypeScript',
    primaryLanguageColor: '#3178c6',
    codeBytes: 27_200,
    estimatedLines: 800,
    commitsCount: 15,
    recentCommitsCount: 3,
    contributorsCount: 1,
    topContributors: [
      { login: 'alice', avatarUrl: null, contributions: 15, htmlUrl: null },
    ],
    forksCount: 0,
    starsCount: 0,
    openPrsCount: 0,
    openIssuesCount: 0,
    latestReleaseTag: null,
    lastCommit: {
      sha: 'sha-1',
      message: 'feat: first commit',
      authorLogin: 'alice',
      authorName: 'Alice',
      authorAvatar: null,
      committedAt: new Date('2026-12-01T00:00:00Z'),
    },
    lastPushAt: new Date('2026-12-01T00:00:00Z'),
    ...overrides,
  };
}

describe('RepoCity API (e2e)', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  const collect = vi.fn<GithubMetricsService['collect']>();
  let alice: string;
  let bob: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GithubMetricsService)
      .useValue({ collect, listUserRepos: vi.fn().mockResolvedValue([]) })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();
    http = request(app.getHttpServer());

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
    alice = await signIn(1, 'alice');
    bob = await signIn(2, 'bob');
  });

  afterAll(async () => {
    await app.close();
  });

  it('lets visitors peek, but keeps everything else behind a session', async () => {
    await http.get('/api/city').expect(200);
    await http.get('/api/city/census').expect(200);
    await http.get('/api/city/scoring').expect(200);
    await http.get('/api/city/events').expect(200);
    await http.get('/api/auth/me').expect(401);
    await http.get('/api/github/repos').expect(401);
    await http
      .post('/api/city/plots')
      .set('Origin', 'http://localhost:4200')
      .send({ fullName: 'alice/tiny' })
      .expect(401);
  });

  it('starts the GitHub OAuth flow with state and PKCE', async () => {
    const res = await http.get('/api/auth/github').expect(302);
    const location = new URL(res.headers['location'] as string);
    expect(location.origin + location.pathname).toBe(
      'https://github.com/login/oauth/authorize',
    );
    expect(location.searchParams.get('client_id')).toBe('test-client-id');
    expect(location.searchParams.get('state')).toBeTruthy();
    expect(location.searchParams.get('code_challenge')).toBeTruthy();
    expect(String(res.headers['set-cookie'])).toMatch(/HttpOnly/i);
  });

  it('sends a failed callback back to /login with the reason', async () => {
    const res = await http
      .get('/api/auth/github/callback?error=access_denied&state=x')
      .expect(302);
    expect(res.headers['location']).toBe(
      'http://localhost:4200/login?error=access_denied',
    );
  });

  it('returns the signed-in user, without the GitHub token', async () => {
    const res = await http.get('/api/auth/me').set('Cookie', alice).expect(200);
    expect(res.body).toMatchObject({ username: 'alice', githubId: 1 });
    expect(JSON.stringify(res.body)).not.toMatch(/gho_|encrypted/i);
  });

  it('starts as an empty city', async () => {
    const res = await http.get('/api/city').set('Cookie', alice).expect(200);
    expect(res.body.plots).toEqual([]);
    expect(res.body.census).toMatchObject({
      plots: 0,
      occupants: 0,
      totalCommits: 0,
    });
  });

  it('validates the body of a new plot', async () => {
    await http
      .post('/api/city/plots')
      .set('Cookie', alice)
      .send({ fullName: 'not a repo' })
      .expect(400);
    await http
      .post('/api/city/plots')
      .set('Cookie', alice)
      .send({})
      .expect(400);
  });

  it('builds the first plot at the centre, with its event', async () => {
    collect.mockResolvedValueOnce(metrics());
    const res = await http
      .post('/api/city/plots')
      .set('Cookie', alice)
      .send({ fullName: 'alice/tiny' })
      .expect(201);
    expect(collect).toHaveBeenCalledWith('gho_alice', 'alice', 'tiny');
    expect(res.body.plot).toMatchObject({
      fullName: 'alice/tiny',
      tier: 'tiny_house',
      grid: { x: 0, y: 0 },
      isMine: true,
    });
    expect(res.body.event).toMatchObject({
      type: 'plot_created',
      actorLogin: 'alice',
    });
  });

  it('refuses the same repository twice, whoever builds it', async () => {
    collect.mockResolvedValueOnce(metrics());
    const res = await http
      .post('/api/city/plots')
      .set('Cookie', bob)
      .send({ fullName: 'alice/tiny' })
      .expect(409);
    expect(res.body.errorCode).toBe('already_built');
  });

  it('refuses private repositories and repositories the user cannot push to', async () => {
    collect.mockResolvedValueOnce(
      metrics({ githubRepoId: 200, isPrivate: true }),
    );
    await http
      .post('/api/city/plots')
      .set('Cookie', bob)
      .send({ fullName: 'bob/secret' })
      .expect(422);
    collect.mockResolvedValueOnce(
      metrics({ githubRepoId: 201, viewerCanBuild: false }),
    );
    await http
      .post('/api/city/plots')
      .set('Cookie', bob)
      .send({ fullName: 'facebook/react' })
      .expect(403);
  });

  it('puts the next plot on the next lot of the spiral, visible to every occupant', async () => {
    collect.mockResolvedValueOnce(
      metrics({
        githubRepoId: 102,
        ownerLogin: 'bob',
        repoName: 'lib',
        fullName: 'bob/lib',
      }),
    );
    const created = await http
      .post('/api/city/plots')
      .set('Cookie', bob)
      .send({ fullName: 'bob/lib' })
      .expect(201);
    expect(created.body.plot.grid).toEqual({ x: 1, y: 0 });

    const city = await http.get('/api/city').set('Cookie', alice).expect(200);
    expect(
      city.body.plots.map((p: { fullName: string; isMine: boolean }) => [
        p.fullName,
        p.isMine,
      ]),
    ).toEqual([
      ['alice/tiny', true],
      ['bob/lib', false],
    ]);
    expect(city.body.census).toMatchObject({
      plots: 2,
      occupants: 2,
      totalCommits: 30,
    });

    // A visitor sees the same city, and nothing in it is theirs.
    const peek = await http.get('/api/city').expect(200);
    expect(
      peek.body.plots.map((p: { fullName: string; isMine: boolean }) => [
        p.fullName,
        p.isMine,
      ]),
    ).toEqual([
      ['alice/tiny', false],
      ['bob/lib', false],
    ]);
    const detail = await http
      .get(`/api/city/plots/${created.body.plot.id}`)
      .expect(200);
    expect(detail.body).toMatchObject({ fullName: 'bob/lib', isMine: false });
    await http
      .post(`/api/city/plots/${created.body.plot.id}/sync`)
      .set('Origin', 'http://localhost:4200')
      .expect(401);
  });

  it('syncs: new commits, a release and a tier upgrade become events', async () => {
    const { body } = await http
      .get('/api/city')
      .set('Cookie', alice)
      .expect(200);
    const plotId = body.plots[0].id as number;

    collect.mockResolvedValueOnce(
      metrics({
        estimatedLines: 60_000,
        commitsCount: 18,
        contributorsCount: 8,
        forksCount: 40,
        starsCount: 300,
        latestReleaseTag: 'v1.0.0',
        lastCommit: {
          ...metrics().lastCommit!,
          sha: 'sha-2',
          message: 'feat: motor de construção',
        },
      }),
    );
    const res = await http
      .post(`/api/city/plots/${plotId}/sync`)
      .set('Cookie', alice)
      .expect(200);
    expect(res.body.superseded).toBe(false);
    expect(res.body.events.map((e: { type: string }) => e.type)).toEqual([
      'commit_burst',
      'release_published',
      'tier_upgraded',
    ]);
    expect(res.body.events[0].summary).toBe(
      '+3 commits · "feat: motor de construção"',
    );
    expect(res.body.plot.tier).not.toBe('tiny_house');

    const detail = await http
      .get(`/api/city/plots/${plotId}`)
      .set('Cookie', alice)
      .expect(200);
    expect(detail.body.scoreBreakdown).toHaveLength(5);
    expect(detail.body.recentEvents[0].type).toBe('tier_upgraded');
  });

  it('only lets the owner sync or demolish a plot', async () => {
    const { body } = await http
      .get('/api/city')
      .set('Cookie', alice)
      .expect(200);
    const plotId = body.plots[0].id as number;
    await http
      .post(`/api/city/plots/${plotId}/sync`)
      .set('Cookie', bob)
      .expect(403);
    await http
      .delete(`/api/city/plots/${plotId}`)
      .set('Cookie', bob)
      .expect(403);
    await http.get('/api/city/plots/9999').set('Cookie', alice).expect(404);
    await http.get('/api/city/plots/abc').set('Cookie', alice).expect(400);
  });

  it('pages the live events, newest first', async () => {
    const first = await http
      .get('/api/city/events?limit=2')
      .set('Cookie', bob)
      .expect(200);
    expect(first.body.events).toHaveLength(2);
    expect(first.body.events[0].id).toBeGreaterThan(first.body.events[1].id);
    const next = await http
      .get(`/api/city/events?limit=50&before=${first.body.nextCursor}`)
      .set('Cookie', bob)
      .expect(200);
    expect(
      next.body.events.every(
        (e: { id: number }) => e.id < first.body.nextCursor,
      ),
    ).toBe(true);
  });

  it('demolishes a plot, leaves a crater, and frees its lot for the next one', async () => {
    const { body } = await http
      .get('/api/city')
      .set('Cookie', alice)
      .expect(200);
    expect(body.ruins).toEqual([]);
    const demolished = body.plots[0] as {
      id: number;
      fullName: string;
      grid: { x: number; y: number };
    };
    const plotId = demolished.id;
    await http
      .delete(`/api/city/plots/${plotId}`)
      .set('Cookie', alice)
      .expect(204);
    await http
      .get(`/api/city/plots/${plotId}`)
      .set('Cookie', alice)
      .expect(404);

    // Everyone, visitors included, sees what stood there.
    const after = await http.get('/api/city').expect(200);
    expect(after.body.ruins).toEqual([
      expect.objectContaining({
        fullName: demolished.fullName,
        builderUsername: 'alice',
        grid: demolished.grid,
      }),
    ]);

    collect.mockResolvedValueOnce(
      metrics({
        githubRepoId: 103,
        repoName: 'again',
        fullName: 'alice/again',
      }),
    );
    const rebuilt = await http
      .post('/api/city/plots')
      .set('Cookie', alice)
      .send({ fullName: 'alice/again' })
      .expect(201);
    expect(rebuilt.body.plot.grid).toEqual({ x: 0, y: 0 });
    // Built over: the crater is gone.
    const rebuiltCity = await http.get('/api/city').expect(200);
    expect(rebuiltCity.body.ruins).toEqual([]);
  });

  it('signs out', async () => {
    await http
      .post('/api/auth/logout')
      .set('Cookie', bob)
      .set('Origin', 'http://localhost:4200')
      .expect(204);
    await http.get('/api/auth/me').set('Cookie', bob).expect(401);
  });
});
