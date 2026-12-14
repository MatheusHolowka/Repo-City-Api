import {
  BadGatewayException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';

const API_VERSION = '2022-11-28';
const TIMEOUT_MS = 15_000;

export interface GithubResponse<T> {
  status: number;
  data: T;
  headers: Headers;
}

export interface GithubRequestOptions {
  /** Sends `If-None-Match`: a 304 answer costs nothing against the rate limit. */
  etag?: string | null;
  /** Statuses returned to the caller instead of thrown (304, 204, 404, …). */
  allow?: readonly number[];
}

/** The GitHub API rate limit was hit: 429 with the reset time, so the UI can say when to retry. */
export class GithubRateLimitException extends HttpException {
  constructor(resetAt: Date | null) {
    super(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        error: 'Too Many Requests',
        errorCode: 'github_rate_limited',
        message: 'GitHub API rate limit reached',
        resetAt: resetAt?.toISOString() ?? null,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

/** A thin fetch wrapper for REST and GraphQL, with GitHub's errors mapped to Nest exceptions. */
@Injectable()
export class GithubApiClient {
  private readonly logger = new Logger(GithubApiClient.name);
  private readonly baseUrl: string;

  constructor(config: ConfigService<Env, true>) {
    this.baseUrl = config
      .get('GITHUB_API_URL', { infer: true })
      .replace(/\/$/, '');
  }

  async rest<T>(
    token: string,
    path: string,
    options: GithubRequestOptions = {},
  ): Promise<GithubResponse<T>> {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': API_VERSION,
      'User-Agent': 'RepoCity',
    };
    if (options.etag) headers['If-None-Match'] = options.etag;

    const response = await this.send(`${this.baseUrl}${path}`, { headers });
    if (options.allow?.includes(response.status)) {
      return {
        status: response.status,
        data: (await readJson(response)) as T,
        headers: response.headers,
      };
    }
    if (!response.ok) await this.fail(response, `GET ${path}`);
    return {
      status: response.status,
      data: (await readJson(response)) as T,
      headers: response.headers,
    };
  }

  async graphql<T>(
    token: string,
    query: string,
    variables: Record<string, unknown>,
  ): Promise<T> {
    const response = await this.send(`${this.baseUrl}/graphql`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'RepoCity',
      },
      body: JSON.stringify({ query, variables }),
    });
    if (!response.ok) await this.fail(response, 'POST /graphql');

    const body = (await response.json()) as {
      data?: T;
      errors?: { type?: string; message: string }[];
    };
    if (body.errors?.length) {
      const [first] = body.errors;
      if (first.type === 'NOT_FOUND')
        throw new NotFoundException('Repository not found on GitHub');
      if (first.type === 'RATE_LIMITED')
        throw new GithubRateLimitException(null);
      this.logger.warn(
        `GitHub GraphQL error: ${body.errors.map((e) => e.message).join('; ')}`,
      );
      if (!body.data)
        throw new BadGatewayException('GitHub GraphQL request failed');
    }
    if (!body.data)
      throw new BadGatewayException('GitHub GraphQL returned no data');
    return body.data;
  }

  private async send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      this.logger.warn(
        `GitHub unreachable: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new BadGatewayException('GitHub is unreachable right now');
    }
  }

  private async fail(response: Response, what: string): Promise<never> {
    const remaining = response.headers.get('x-ratelimit-remaining');
    const reset = response.headers.get('x-ratelimit-reset');
    const retryAfter = response.headers.get('retry-after');
    const message = await response.text().catch(() => '');

    if (response.status === 401) {
      throw new UnauthorizedException(
        'GitHub rejected the access token: sign in again',
      );
    }
    if (
      response.status === 429 ||
      (response.status === 403 && (remaining === '0' || retryAfter))
    ) {
      const resetAt = reset
        ? new Date(Number(reset) * 1000)
        : retryAfter
          ? new Date(Date.now() + Number(retryAfter) * 1000)
          : null;
      throw new GithubRateLimitException(resetAt);
    }
    if (response.status === 404)
      throw new NotFoundException('Repository not found on GitHub');
    this.logger.warn(`${what} → ${response.status}: ${message.slice(0, 300)}`);
    throw new BadGatewayException(`GitHub answered ${response.status}`);
  }
}

async function readJson(response: Response): Promise<unknown> {
  if (response.status === 204 || response.status === 304) return null;
  const text = await response.text();
  return text ? (JSON.parse(text) as unknown) : null;
}

/** The page count from a `Link` header (`rel="last"`), for `per_page=1` counting. */
export function lastPageFromLink(link: string | null): number | null {
  if (!link) return null;
  const match = /<[^>]*[?&]page=(\d+)[^>]*>;\s*rel="last"/.exec(link);
  return match ? Number(match[1]) : null;
}
