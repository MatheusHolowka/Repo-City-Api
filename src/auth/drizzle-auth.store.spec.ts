import { authenticationStoreContract } from '@nestjs/authentication/testing';
import { createTestDatabase } from '../testing/test-database.js';
import { DrizzleAuthStore } from './drizzle-auth.store.js';

const cases = authenticationStoreContract(
  async () => {
    const store = new DrizzleAuthStore(await createTestDatabase(), 5);
    return { sessions: store, oidcStates: store };
  },
  { contracts: ['sessions', 'oidcStates'], concurrent: true, maxPending: 5 },
);

describe('DrizzleAuthStore (@nestjs/authentication store contract)', () => {
  it.each(cases.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    await c.run();
  });
});
