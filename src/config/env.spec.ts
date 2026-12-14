import { describe, expect, it } from 'vitest';
import { envSchema } from './env.js';

const required = {
  GITHUB_CLIENT_ID: 'id',
  GITHUB_CLIENT_SECRET: 'secret',
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
};

describe('REFERENCE_REPOSITORIES', () => {
  it('defaults to an empty list', () => {
    expect(envSchema.parse(required).REFERENCE_REPOSITORIES).toEqual([]);
  });

  it('splits, trims and lowercases owner/name entries', () => {
    const env = envSchema.parse({
      ...required,
      REFERENCE_REPOSITORIES: ' LarpCity/larp , microsoft/vscode,',
    });
    expect(env.REFERENCE_REPOSITORIES).toEqual([
      'larpcity/larp',
      'microsoft/vscode',
    ]);
  });

  it('rejects entries that are not owner/name', () => {
    expect(
      envSchema.safeParse({ ...required, REFERENCE_REPOSITORIES: 'larp' })
        .success,
    ).toBe(false);
  });

  it('is refused in production', () => {
    const result = envSchema.safeParse({
      ...required,
      NODE_ENV: 'production',
      REFERENCE_REPOSITORIES: 'larpcity/larp',
    });
    expect(result.success).toBe(false);
  });
});
