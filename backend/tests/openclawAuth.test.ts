import { describe, it, expect, beforeEach } from 'vitest';
import { config } from '../src/config/env.js';
import { requireOpenClawAuth, isLocalAddress, verifyOpenClawToken } from '../src/middleware/openclawAuth.js';

const makeMockRes = () => {
  const res: any = {
    statusCode: 200,
    body: undefined,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
  };
  return res;
};

describe('openclawAuth middleware', () => {
  beforeEach(() => {
    config.OPENCLAW_ALLOW_REMOTE = false;
    config.OPENCLAW_TOKEN = 'super-secret-openclaw-token';
  });

  it('recognizes only loopback socket addresses', () => {
    expect(isLocalAddress('127.0.0.1')).toBe(true);
    expect(isLocalAddress('::1')).toBe(true);
    expect(isLocalAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isLocalAddress('203.0.113.10')).toBe(false);
    expect(isLocalAddress(null)).toBe(false);
  });

  it('rejects remote socket even with spoofed Origin/Host localhost headers', () => {
    const req: any = {
      socket: { remoteAddress: '203.0.113.10' },
      hostname: 'localhost',
      headers: { origin: 'http://localhost:5173', host: 'localhost:3001' },
      header: () => 'super-secret-openclaw-token',
    };
    const res = makeMockRes();
    let called = false;

    requireOpenClawAuth(req, res, () => { called = true; });
    expect(called).toBe(false);
    expect(res.statusCode).toBe(403);
  });

  it('fails closed with 503 when OPENCLAW_TOKEN is unset', () => {
    config.OPENCLAW_TOKEN = '';
    const req: any = {
      socket: { remoteAddress: '127.0.0.1' },
      headers: {},
      header: () => undefined,
    };
    const res = makeMockRes();
    let called = false;

    requireOpenClawAuth(req, res, () => { called = true; });
    expect(called).toBe(false);
    expect(res.statusCode).toBe(503);
  });

  it('rejects missing or wrong token with 401 and accepts valid token', () => {
    const badReq: any = {
      socket: { remoteAddress: '127.0.0.1' },
      headers: {},
      header: () => 'wrong-token',
    };
    const badRes = makeMockRes();
    let badCalled = false;
    requireOpenClawAuth(badReq, badRes, () => { badCalled = true; });
    expect(badCalled).toBe(false);
    expect(badRes.statusCode).toBe(401);

    const goodReq: any = {
      socket: { remoteAddress: '127.0.0.1' },
      headers: {},
      header: (name: string) => (name === 'X-OpenClaw-Token' ? 'super-secret-openclaw-token' : undefined),
    };
    const goodRes = makeMockRes();
    let goodCalled = false;
    requireOpenClawAuth(goodReq, goodRes, () => { goodCalled = true; });
    expect(goodCalled).toBe(true);
    expect(verifyOpenClawToken('super-secret-openclaw-token')).toBe(true);
    expect(verifyOpenClawToken('short')).toBe(false);
  });
});
