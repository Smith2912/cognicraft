import express from 'express';
import passport from 'passport';
import { Strategy as GitHubStrategy } from 'passport-github2';
import { config, isGitHubOAuthConfigured } from '../config/env.js';
import {
  generateTokenPair,
  verifyRefreshToken,
  createOrUpdateUserFromGitHub,
  createOAuthExchangeCode,
  consumeOAuthExchangeCode,
} from '../utils/auth.js';
import { User } from '../models/User.js';
import { authenticateToken, AuthenticatedRequest } from '../middleware/auth.js';

const router = express.Router();

// Register GitHub OAuth Strategy only when credentials are configured
if (isGitHubOAuthConfigured) {
  passport.use(new GitHubStrategy({
    clientID: config.GITHUB_CLIENT_ID,
    clientSecret: config.GITHUB_CLIENT_SECRET,
    callbackURL: config.GITHUB_CALLBACK_URL,
  }, async (_accessToken: string, _refreshToken: string, profile: any, done: any) => {
    try {
      const user = await createOrUpdateUserFromGitHub(profile);
      return done(null, user);
    } catch (error) {
      return done(error, null);
    }
  }));
}

// GitHub OAuth login
router.get('/github', (req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (!isGitHubOAuthConfigured) {
    res.status(503).json({
      error: 'Service Unavailable',
      message: 'GitHub OAuth is not configured',
    });
    return;
  }
  passport.authenticate('github', { scope: ['user:email'], session: false })(req, res, next);
});

// GitHub OAuth callback
router.get('/github/callback', (req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (!isGitHubOAuthConfigured) {
    res.redirect(`${config.FRONTEND_URL}/auth/error?message=${encodeURIComponent('GitHub OAuth is not configured')}`);
    return;
  }

  passport.authenticate('github', { session: false }, (err: any, user: User | false | null) => {
    if (err || !user) {
      console.error('GitHub OAuth callback error:', err);
      res.redirect(`${config.FRONTEND_URL}/auth/error?message=${encodeURIComponent('Authentication failed')}`);
      return;
    }

    try {
      const code = createOAuthExchangeCode(user.id);
      res.redirect(`${config.FRONTEND_URL}/auth/success?code=${encodeURIComponent(code)}`);
    } catch (error) {
      console.error('GitHub OAuth code generation error:', error);
      res.redirect(`${config.FRONTEND_URL}/auth/error?message=${encodeURIComponent('Authentication failed')}`);
    }
  })(req, res, next);
});

// Exchange short-lived one-time OAuth code for JWT pair
router.post('/exchange', async (req: express.Request, res: express.Response) => {
  const { code } = req.body || {};
  if (!code || typeof code !== 'string') {
    res.status(400).json({
      error: 'Bad Request',
      message: 'Authorization code is required',
    });
    return;
  }

  const userId = consumeOAuthExchangeCode(code);
  if (!userId) {
    res.status(401).json({
      error: 'Unauthorized',
      message: 'Invalid or expired authorization code',
    });
    return;
  }

  try {
    const user = await User.findByPk(userId);
    if (!user) {
      res.status(401).json({
        error: 'Unauthorized',
        message: 'User not found',
      });
      return;
    }

    const tokens = generateTokenPair(user);
    res.json({
      token: tokens.accessToken,
      refresh_token: tokens.refreshToken,
      user: user.toPublicJSON(),
    });
  } catch (error) {
    console.error('OAuth code exchange error:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to exchange authorization code',
    });
  }
});

// Get current user info
router.get('/me', authenticateToken, (req: express.Request, res: express.Response) => {
  const user = (req as AuthenticatedRequest).user;
  res.json({ user: user.toPublicJSON() });
});

// Logout (client-side token deletion)
router.post('/logout', authenticateToken, (_req: express.Request, res: express.Response) => {
  res.json({ message: 'Logged out successfully' });
});

// Refresh JWT pair
router.post('/refresh', async (req: express.Request, res: express.Response) => {
  const { refresh_token } = req.body || {};
  if (!refresh_token || typeof refresh_token !== 'string') {
    res.status(400).json({
      error: 'Bad Request',
      message: 'refresh_token is required',
    });
    return;
  }

  try {
    const decoded = verifyRefreshToken(refresh_token);
    const user = await User.findByPk(decoded.userId);
    if (!user) {
      res.status(401).json({
        error: 'Unauthorized',
        message: 'User not found',
      });
      return;
    }

    const tokens = generateTokenPair(user);
    res.json({
      token: tokens.accessToken,
      refresh_token: tokens.refreshToken,
      user: user.toPublicJSON(),
    });
  } catch {
    res.status(401).json({
      error: 'Unauthorized',
      message: 'Invalid or expired refresh token',
    });
  }
});

export default router;
