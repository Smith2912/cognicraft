import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { config } from '../config/env.js';

const LOCAL_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export const isLocalAddress = (remoteAddress?: string | null): boolean => {
  if (!remoteAddress) return false;
  return LOCAL_IPS.has(remoteAddress);
};

export const isLocalSocket = (remoteAddress?: string | null): boolean => {
  return isLocalAddress(remoteAddress);
};

export const verifyOpenClawToken = (provided?: string | null): boolean => {
  const expected = config.OPENCLAW_TOKEN;
  if (!expected || !provided) return false;
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
};

export const requireOpenClawAuth = (req: Request, res: Response, next: NextFunction) => {
  const allowRemote = config.OPENCLAW_ALLOW_REMOTE === true;

  if (!allowRemote && !isLocalAddress(req.socket?.remoteAddress)) {
    return res.status(403).json({ error: 'Forbidden', message: 'OpenClaw API is local-only' });
  }

  if (!config.OPENCLAW_TOKEN) {
    return res.status(503).json({
      error: 'Service Unavailable',
      message: 'OpenClaw API is disabled (OPENCLAW_TOKEN not configured)',
    });
  }

  const headerToken = req.header('X-OpenClaw-Token');
  if (!verifyOpenClawToken(headerToken)) {
    return res.status(401).json({ error: 'Unauthorized', message: 'Invalid OpenClaw token' });
  }

  return next();
};
