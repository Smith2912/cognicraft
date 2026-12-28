import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config/env.js';
import { User } from '../models/User.js';

export const JWT_ISSUER = 'cognicraft-api';
export const JWT_AUDIENCE = 'cognicraft-client';

const OAUTH_CODE_TTL_MS = 60_000;
const oauthExchangeCodes = new Map<string, { userId: string; expiresAt: number }>();

const pruneExpiredOAuthCodes = (now = Date.now()): void => {
  for (const [code, entry] of oauthExchangeCodes.entries()) {
    if (entry.expiresAt <= now) {
      oauthExchangeCodes.delete(code);
    }
  }
};

export const createOAuthExchangeCode = (userId: string): string => {
  pruneExpiredOAuthCodes();
  const code = crypto.randomBytes(32).toString('hex');
  oauthExchangeCodes.set(code, {
    userId,
    expiresAt: Date.now() + OAUTH_CODE_TTL_MS,
  });
  return code;
};

export const consumeOAuthExchangeCode = (code: string): string | null => {
  pruneExpiredOAuthCodes();
  if (!code || typeof code !== 'string') return null;
  const entry = oauthExchangeCodes.get(code);
  if (!entry) return null;
  oauthExchangeCodes.delete(code);
  if (entry.expiresAt <= Date.now()) return null;
  return entry.userId;
};

export interface JWTPayload {
  userId: string;
  username: string;
  subscription_tier: 'free' | 'pro';
  iat?: number;
  exp?: number;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

// Generate JWT access token
export const generateAccessToken = (user: User): string => {
  const payload: JWTPayload = {
    userId: user.id,
    username: user.username,
    subscription_tier: user.subscription_tier,
  };

  return jwt.sign(payload, config.JWT_SECRET, {
    expiresIn: config.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'],
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  });
};

// Generate JWT refresh token
export const generateRefreshToken = (user: User): string => {
  const payload = {
    userId: user.id,
    type: 'refresh',
  };

  return jwt.sign(payload, config.REFRESH_TOKEN_SECRET, {
    expiresIn: config.JWT_REFRESH_EXPIRES_IN as jwt.SignOptions['expiresIn'],
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  });
};

// Generate both tokens
export const generateTokenPair = (user: User): TokenPair => {
  return {
    accessToken: generateAccessToken(user),
    refreshToken: generateRefreshToken(user),
  };
};

// Verify JWT access token
export const verifyAccessToken = (token: string): JWTPayload => {
  try {
    const decoded = jwt.verify(token, config.JWT_SECRET, {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }) as JWTPayload;

    return decoded;
  } catch {
    throw new Error('Invalid or expired token');
  }
};

// Verify JWT refresh token
export const verifyRefreshToken = (token: string): { userId: string; type: string } => {
  try {
    const decoded = jwt.verify(token, config.REFRESH_TOKEN_SECRET, {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }) as { userId: string; type: string };

    if (decoded.type !== 'refresh') {
      throw new Error('Invalid refresh token');
    }

    return decoded;
  } catch {
    throw new Error('Invalid or expired refresh token');
  }
};

// Extract token from Authorization header
export const extractBearerToken = (authHeader?: string): string | null => {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  return authHeader.substring(7);
};

// Create or update user from GitHub profile
export const createOrUpdateUserFromGitHub = async (profile: any): Promise<User> => {
  const {
    id: githubId,
    username,
    emails,
    photos,
  } = profile;

  const email = emails && emails.length > 0 ? emails[0].value : undefined;
  const avatarUrl = photos && photos.length > 0 ? photos[0].value : undefined;

  try {
    // Try to find existing user by GitHub ID
    let user = await User.findOne({ where: { github_id: githubId.toString() } });

    if (user) {
      // Update existing user
      user.username = username || user.username;
      user.email = email || user.email;
      user.avatar_url = avatarUrl || user.avatar_url;
      await user.save();
    } else {
      // Check if username already exists
      const existingUser = await User.findOne({ where: { username } });

      if (existingUser) {
        throw new Error(`Username ${username} is already taken`);
      }

      // Create new user
      user = await User.create({
        username,
        email,
        avatar_url: avatarUrl,
        github_id: githubId.toString(),
        subscription_tier: 'free',
      });
    }

    return user;
  } catch (error) {
    console.error('Error creating/updating user from GitHub:', error);
    throw error;
  }
};

export default {
  generateAccessToken,
  generateRefreshToken,
  generateTokenPair,
  verifyAccessToken,
  verifyRefreshToken,
  extractBearerToken,
  createOrUpdateUserFromGitHub,
  createOAuthExchangeCode,
  consumeOAuthExchangeCode,
};
