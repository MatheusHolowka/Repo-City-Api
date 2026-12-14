import { randomBytes } from 'node:crypto';
import { TokenCipher } from './token-crypto.service.js';

describe('TokenCipher', () => {
  const cipher = new TokenCipher(randomBytes(32).toString('base64'));

  it('round-trips a token', () => {
    const encrypted = cipher.encrypt('gho_abc123');
    expect(encrypted).not.toContain('gho_abc123');
    expect(cipher.decrypt(encrypted)).toBe('gho_abc123');
  });

  it('uses a fresh IV for every encryption', () => {
    expect(cipher.encrypt('same')).not.toBe(cipher.encrypt('same'));
  });

  it('rejects a tampered ciphertext', () => {
    const [v, iv, tag, ct] = cipher.encrypt('gho_abc123').split('.');
    const flipped = Buffer.from(ct, 'base64url');
    flipped[0] ^= 0xff;
    expect(() =>
      cipher.decrypt([v, iv, tag, flipped.toString('base64url')].join('.')),
    ).toThrow();
  });

  it('rejects a token encrypted with another key', () => {
    const other = new TokenCipher(randomBytes(32).toString('base64'));
    expect(() => cipher.decrypt(other.encrypt('gho_abc123'))).toThrow();
  });

  it('refuses a key that is not 32 bytes', () => {
    expect(() => new TokenCipher(randomBytes(16).toString('base64'))).toThrow(
      TypeError,
    );
  });
});
