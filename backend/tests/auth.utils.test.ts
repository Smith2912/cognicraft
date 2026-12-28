import { describe, it, expect, beforeEach } from 'vitest';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-jwt-secret-key-at-least-32-characters-long';
process.env.REFRESH_TOKEN_SECRET = 'test-refresh-secret-key-at-least-32-chars-long';

import {
  generateAccessToken,
  generateRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  createOAuthExchangeCode,
  consumeOAuthExchangeCode,
} from '../src/utils/auth.js';
import jwt from 'jsonwebtoken';

const fakeUser = {
  id: '00000000-0000-4000-8000-000000000001',
  username: 'octo-cat',
  subscription_tier: 'free',
} as any;

describe('auth utils', () => {
  beforeEach(() => {
    process.env.NODE_ENV = 'test';
  });

  it('round-trips access and refresh tokens with issuer/audience checks', () => {
    const access = generateAccessToken(fakeUser);
    const refresh = generateRefreshToken(fakeUser);

    const decodedAccess = verifyAccessToken(access);
    expect(decodedAccess.userId).toBe(fakeUser.id);
    expect(decodedAccess.username).toBe(fakeUser.username);

    const decodedRefresh = verifyRefreshToken(refresh);
    expect(decodedRefresh.userId).toBe(fakeUser.id);
    expect(decodedRefresh.type).toBe('refresh');
  });

  it('rejects tokens signed with wrong secret or missing issuer/audience', () => {
    const wrongSecret = jwt.sign(
      { userId: fakeUser.id, username: fakeUser.username, subscription_tier: 'free' },
      'wrong-secret',
      { issuer: 'cognicraft-api', audience: 'cognicraft-client' }
    );
    expect(() => verifyAccessToken(wrongSecret)).toThrow();

    const missingClaims = jwt.sign(
      { userId: fakeUser.id, username: fakeUser.username, subscription_tier: 'free' },
      process.env.JWT_SECRET!
    );
    expect(() => verifyAccessToken(missingClaims)).toThrow();
  });

  it('enforces single-use OAuth exchange codes', () => {
    const code = createOAuthExchangeCode(fakeUser.id);
    expect(code.length).toBeGreaterThanOrEqual(32);

    // First consumption succeeds
    expect(consumeOAuthExchangeCode(code)).toBe(fakeUser.id);
    // Replay fails
    expect(consumeOAuthExchangeCode(code)).toBeNull();
    // Unknown code fails
    expect(consumeOAuthExchangeCode('nonexistent')).toBeNull();
  });
});
