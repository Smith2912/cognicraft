import { apiClient, ApiResponse } from './apiClient.js';
import { API_CONFIG, APP_CONFIG, buildFullUrl } from './config.js';

export interface User {
  id: string;
  username: string;
  email?: string;
  avatar_url?: string;
  created_at: string;
  updated_at?: string;
}

export interface AuthResponse {
  token: string;
  refresh_token?: string;
  user: User;
}

class AuthService {
  // Start GitHub OAuth flow
  public startGitHubAuth(): void {
    const authUrl = buildFullUrl(API_CONFIG.ENDPOINTS.AUTH_GITHUB);
    window.location.href = authUrl;
  }

  // Exchange one-time OAuth code for JWT tokens and user data
  public async exchangeOAuthCode(code: string): Promise<User> {
    const response: ApiResponse<AuthResponse> = await apiClient.post(
      API_CONFIG.ENDPOINTS.AUTH_EXCHANGE,
      { code }
    );
    const { token, refresh_token, user } = response.data;
    this.setToken(token);
    if (refresh_token) {
      apiClient.setRefreshToken(refresh_token);
    }
    this.setUser(user);
    return user;
  }

  // Inspect browser URL for OAuth redirect (/auth/success?code=... or /auth/error?message=...)
  public async handleOAuthRedirect(): Promise<{ user: User | null; error: string | null }> {
    const { pathname, search } = window.location;
    if (pathname === '/auth/error') {
      const params = new URLSearchParams(search);
      const message = params.get('message') || 'GitHub authentication failed';
      window.history.replaceState({}, '', '/');
      return { user: null, error: message };
    }

    if (pathname === '/auth/success') {
      const params = new URLSearchParams(search);
      const code = params.get('code');
      window.history.replaceState({}, '', '/');

      if (!code) {
        return { user: null, error: 'Missing authorization code from GitHub login' };
      }

      try {
        const user = await this.exchangeOAuthCode(code);
        return { user, error: null };
      } catch (error: any) {
        console.error('OAuth code exchange failed:', error);
        this.clearAuth();
        return { user: null, error: error?.message || 'Failed to complete GitHub login' };
      }
    }

    return { user: null, error: null };
  }

  // Get current authenticated user
  public async getCurrentUser(): Promise<User> {
    try {
      const response: ApiResponse<{ user: User }> = await apiClient.get(
        API_CONFIG.ENDPOINTS.AUTH_ME
      );

      const user = response.data.user;
      this.setUser(user);
      return user;
    } catch (error) {
      this.clearAuth();
      throw error;
    }
  }

  // Logout user
  public async logout(): Promise<void> {
    try {
      if (this.isAuthenticated()) {
        await apiClient.post(API_CONFIG.ENDPOINTS.AUTH_LOGOUT, undefined, { _silent: true });
      }
    } catch (error) {
      console.error('Logout error:', error);
    } finally {
      this.clearAuth();
    }
  }

  // Token management (delegates to apiClient)
  public isAuthenticated(): boolean {
    return apiClient.isAuthenticated();
  }

  public getToken(): string | null {
    return apiClient.getToken();
  }

  public setToken(token: string): void {
    apiClient.setToken(token);
  }

  // User data management
  public getUser(): User | null {
    const userData = localStorage.getItem(APP_CONFIG.USER_KEY);
    if (userData) {
      try {
        return JSON.parse(userData);
      } catch {
        localStorage.removeItem(APP_CONFIG.USER_KEY);
      }
    }
    return null;
  }

  public setUser(user: User): void {
    localStorage.setItem(APP_CONFIG.USER_KEY, JSON.stringify(user));
  }

  public clearAuth(): void {
    apiClient.clearAuth();
  }

  // Check if user data is available locally
  public hasUserData(): boolean {
    return !!this.getUser();
  }

  // Initialize auth state on app load
  public async initializeAuth(): Promise<User | null> {
    if (!this.isAuthenticated()) {
      return null;
    }

    try {
      return await this.getCurrentUser();
    } catch (error) {
      console.error('Auth initialization failed:', error);
      this.clearAuth();
      return null;
    }
  }

  // Migration helper: Check if user has localStorage project data to migrate
  public hasLocalStorageData(): boolean {
    const checkArrayKey = (key: string): boolean => {
      const raw = localStorage.getItem(key);
      if (!raw) return false;
      try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) && parsed.length > 0;
      } catch {
        return false;
      }
    };

    return checkArrayKey('plannerProjects') || checkArrayKey('cognicraft_projects');
  }

  // Mark data as migrated
  public setMigrationComplete(): void {
    localStorage.setItem(APP_CONFIG.MIGRATION_KEY, 'true');
  }

  public isMigrationComplete(): boolean {
    return localStorage.getItem(APP_CONFIG.MIGRATION_KEY) === 'true';
  }
}

// Export singleton instance
export const authService = new AuthService();
