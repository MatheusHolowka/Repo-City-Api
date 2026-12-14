import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// ConfigModule validates the environment when AppModule is imported: set it first.
const dir = mkdtempSync(join(tmpdir(), 'repocity-e2e-'));
Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: `file:${join(dir, 'e2e.db').replaceAll('\\', '/')}`,
  FRONTEND_URL: 'http://localhost:4200',
  GITHUB_CLIENT_ID: 'test-client-id',
  GITHUB_CLIENT_SECRET: 'test-client-secret',
  TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  GITHUB_WEBHOOK_SECRET: 'e2e-webhook-secret',
  REPO_MONITOR_ENABLED: 'false',
});
