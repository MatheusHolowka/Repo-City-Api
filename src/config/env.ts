import { z } from 'zod';

const base64Key32 = z
  .string()
  .refine((value) => Buffer.from(value, 'base64').length === 32, {
    message: 'must be 32 bytes encoded as base64 (openssl rand -base64 32)',
  });

/** "owner/name, owner/name" → ['owner/name', …], lowercased. */
const repositoryList = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
  )
  .pipe(
    z.array(
      z
        .string()
        .regex(/^[\w.-]+\/[\w.-]+$/, 'use owner/name, separated by commas'),
    ),
  );

export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    /** Public origin of the Angular app, e.g. http://localhost:4200. */
    FRONTEND_URL: z.url().default('http://localhost:4200'),
    /** libSQL URL: file:./data/repocity.db locally, libsql://… for Turso. */
    DATABASE_URL: z.string().min(1).default('file:./data/repocity.db'),
    DATABASE_AUTH_TOKEN: z.string().optional(),

    GITHUB_CLIENT_ID: z.string().min(1),
    GITHUB_CLIENT_SECRET: z.string().min(1),
    /** Must match the OAuth App's "Authorization callback URL". */
    GITHUB_CALLBACK_URL: z
      .url()
      .default('http://localhost:4200/api/auth/github/callback'),
    /** Space-separated OAuth scopes. `read:user` lists public repos only; add `repo` for private ones. */
    GITHUB_OAUTH_SCOPES: z.string().default('read:user user:email'),
    GITHUB_API_URL: z.url().default('https://api.github.com'),

    /** AES-256-GCM key for GitHub access tokens at rest. */
    TOKEN_ENCRYPTION_KEY: base64Key32,

    /** Interval of the commit monitor: hot repositories are checked on every tick. */
    REPO_POLL_INTERVAL_MS: z.coerce.number().int().min(10_000).default(45_000),
    /** Turns the commit monitor off (tests, or a second instance). */
    REPO_MONITOR_ENABLED: z.stringbool().default(true),
    /** Full re-read of each plot (stars, PRs, releases change without commits). */
    REPO_FULL_REFRESH_MS: z.coerce
      .number()
      .int()
      .min(60_000)
      .default(15 * 60_000),
    /** HMAC secret of the optional GitHub webhook: unset, the route is not registered. */
    GITHUB_WEBHOOK_SECRET: z.string().optional(),
    /**
     * Development only: public repositories anyone may build without write
     * permission, to see how a big real repository looks. Refused in production.
     */
    REFERENCE_REPOSITORIES: repositoryList,
  })
  .refine(
    (env) =>
      env.NODE_ENV !== 'production' || env.REFERENCE_REPOSITORIES.length === 0,
    {
      path: ['REFERENCE_REPOSITORIES'],
      message: 'reference repositories are for development only',
    },
  );

export type Env = z.infer<typeof envSchema>;

/** For ConfigModule.forRoot({ validate }): stops the app at startup on a bad or missing variable. */
export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(
      `Invalid environment configuration:\n${issues}\nSee .env.example.`,
    );
  }
  return parsed.data;
}
