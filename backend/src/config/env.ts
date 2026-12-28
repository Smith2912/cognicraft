import dotenv from 'dotenv';

// Load environment variables
dotenv.config();

export const config = {
  // Server Configuration
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: parseInt(process.env.PORT || '3001', 10),
  API_VERSION: process.env.API_VERSION || 'v1',

  // Database Configuration
  DATABASE_URL: process.env.DATABASE_URL || 'postgresql://localhost:5432/cognicraft',
  DATABASE_HOST: process.env.DATABASE_HOST || 'localhost',
  DATABASE_PORT: parseInt(process.env.DATABASE_PORT || '5432', 10),
  DATABASE_NAME: process.env.DATABASE_NAME || 'cognicraft',
  DATABASE_USER: process.env.DATABASE_USER || 'postgres',
  DATABASE_PASSWORD: process.env.DATABASE_PASSWORD || 'password',
  DATABASE_SSL: process.env.DATABASE_SSL === 'true',

  // Authentication
  JWT_SECRET: process.env.JWT_SECRET || 'your-super-secret-jwt-key-here',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
  JWT_REFRESH_EXPIRES_IN: process.env.JWT_REFRESH_EXPIRES_IN || '30d',
  REFRESH_TOKEN_SECRET: process.env.REFRESH_TOKEN_SECRET || 'your-super-secret-refresh-token-key',

  // GitHub OAuth
  GITHUB_CLIENT_ID: process.env.GITHUB_CLIENT_ID || '',
  GITHUB_CLIENT_SECRET: process.env.GITHUB_CLIENT_SECRET || '',
  GITHUB_CALLBACK_URL: process.env.GITHUB_CALLBACK_URL || 'http://localhost:3001/api/v1/auth/github/callback',

  // Frontend URL
  FRONTEND_URL: process.env.FRONTEND_URL || 'http://localhost:5173',

  // Rate Limiting
  RATE_LIMIT_WINDOW_MS: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '900000', 10),
  RATE_LIMIT_MAX_REQUESTS: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS || '100', 10),

  // OpenClaw Security
  OPENCLAW_TOKEN: process.env.OPENCLAW_TOKEN || '',
  OPENCLAW_ALLOW_REMOTE: process.env.OPENCLAW_ALLOW_REMOTE === 'true',

  // Local Workspace Sync (zero-DB shared JSON store for T3 Code MCP)
  COGNICRAFT_STORE_PATH: process.env.COGNICRAFT_STORE_PATH || '',
  COGNICRAFT_INDEX_DB: process.env.COGNICRAFT_INDEX_DB || '',
  COGNICRAFT_SERVE_UI: process.env.COGNICRAFT_SERVE_UI === 'true',
  COGNICRAFT_DIST_DIR: process.env.COGNICRAFT_DIST_DIR || '',
  COGNICRAFT_LOCAL_WORKSPACE:
    process.env.COGNICRAFT_LOCAL_WORKSPACE !== undefined
      ? process.env.COGNICRAFT_LOCAL_WORKSPACE === 'true'
      : process.env.NODE_ENV !== 'production',

  // Logging
  LOG_LEVEL: process.env.LOG_LEVEL || 'info',
};

export const isGitHubOAuthConfigured = Boolean(
  config.GITHUB_CLIENT_ID && config.GITHUB_CLIENT_SECRET
);

const isWeakSecret = (value?: string): boolean => {
  if (!value) return true;
  if (value.length < 32) return true;
  return value.includes('your-super-secret');
};

// Validate required environment variables for production
if (config.NODE_ENV === 'production') {
  const requiredEnvVars = [
    'DATABASE_URL',
    'JWT_SECRET',
    'REFRESH_TOKEN_SECRET',
    'GITHUB_CLIENT_ID',
    'GITHUB_CLIENT_SECRET',
  ];

  for (const envVar of requiredEnvVars) {
    if (!process.env[envVar]) {
      console.error(`❌ Missing required environment variable: ${envVar}`);
      process.exit(1);
    }
  }

  if (isWeakSecret(process.env.JWT_SECRET) || isWeakSecret(process.env.REFRESH_TOKEN_SECRET)) {
    console.error('❌ JWT_SECRET and REFRESH_TOKEN_SECRET must be at least 32 characters and not use default placeholders.');
    process.exit(1);
  }
} else if (config.NODE_ENV !== 'test') {
  if (!isGitHubOAuthConfigured) {
    console.warn('⚠️  Missing GITHUB_CLIENT_ID/GITHUB_CLIENT_SECRET (GitHub OAuth endpoints will return 503)');
  }
  if (!config.OPENCLAW_TOKEN) {
    console.warn('⚠️  Missing OPENCLAW_TOKEN (OpenClaw API and WebSocket endpoints will be disabled)');
  }
}

export default config;
