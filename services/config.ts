export const normalizeApiBaseUrl = (raw?: string): string => {
  if (!raw) return '';
  let trimmed = raw.trim();
  if (!trimmed) return '';
  // Strip trailing slashes
  trimmed = trimmed.replace(/\/+$/, '');
  // Strip a trailing /api segment so endpoints starting with /api/v1 never double-prefix
  trimmed = trimmed.replace(/\/api$/i, '');
  return trimmed;
};

export const API_CONFIG = {
  BASE_URL: normalizeApiBaseUrl(import.meta.env.VITE_API_URL),
  API_VERSION: 'v1',
  ENDPOINTS: {
    // Authentication
    AUTH_GITHUB: '/api/v1/auth/github',
    AUTH_EXCHANGE: '/api/v1/auth/exchange',
    AUTH_REFRESH: '/api/v1/auth/refresh',
    AUTH_ME: '/api/v1/auth/me',
    AUTH_LOGOUT: '/api/v1/auth/logout',

    // Projects
    PROJECTS: '/api/v1/projects',
    PROJECT_DETAIL: '/api/v1/projects/:id',
    PROJECT_CANVAS: '/api/v1/projects/:id/canvas',
    PROJECT_NODES: '/api/v1/projects/:id/nodes',
    PROJECT_NODE_DETAIL: '/api/v1/projects/:id/nodes/:nodeId',

    // System
    HEALTH: '/health',
    STATUS: '/api/v1/status',
  },
};

export const APP_CONFIG = {
  TOKEN_KEY: 'cognicraft_token',
  REFRESH_TOKEN_KEY: 'cognicraft_refresh_token',
  USER_KEY: 'cognicraft_user',
  MIGRATION_KEY: 'cognicraft_migrated',
  DEFAULT_TIMEOUT: 10000,
  MAX_RETRIES: 3,
};

// Build a relative endpoint path with encoded params (for use with apiClient, which sets baseURL)
export const buildUrl = (endpoint: string, params: Record<string, string> = {}): string => {
  let path = endpoint;
  Object.entries(params).forEach(([key, value]) => {
    path = path.replace(`:${key}`, encodeURIComponent(value));
  });
  return path;
};

// Build a full URL including API_CONFIG.BASE_URL (for browser navigation like OAuth redirects)
export const buildFullUrl = (endpoint: string, params: Record<string, string> = {}): string => {
  return `${API_CONFIG.BASE_URL}${buildUrl(endpoint, params)}`;
};
