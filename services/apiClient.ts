import axios, { AxiosInstance, AxiosRequestConfig, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { API_CONFIG, APP_CONFIG } from './config.js';

export interface ApiResponse<T = any> {
  data: T;
  status: number;
  message?: string;
}

export interface ApiError {
  message: string;
  status: number;
  details?: any;
}

export interface ApiRequestConfig extends AxiosRequestConfig {
  _silent?: boolean;
  _retry?: boolean;
}

type RetryableRequestConfig = InternalAxiosRequestConfig & {
  _silent?: boolean;
  _retry?: boolean;
};

class ApiClient {
  private client: AxiosInstance;
  private errorHandler?: (error: ApiError) => void;
  private refreshPromise: Promise<string | null> | null = null;

  constructor() {
    this.client = axios.create({
      baseURL: API_CONFIG.BASE_URL,
      timeout: APP_CONFIG.DEFAULT_TIMEOUT,
      headers: {
        'Content-Type': 'application/json',
      },
    });

    // Request interceptor to add auth token
    this.client.interceptors.request.use(
      (config) => {
        const token = this.getToken();
        if (token) {
          config.headers.Authorization = `Bearer ${token}`;
        }
        return config;
      },
      (error) => Promise.reject(error)
    );

    // Response interceptor for single-flight refresh & error handling
    this.client.interceptors.response.use(
      (response) => response,
      async (error) => {
        const originalRequest = error.config as RetryableRequestConfig | undefined;
        const status = error.response?.status;
        const url = originalRequest?.url || '';
        const isAuthEndpoint =
          url.includes('/auth/refresh') ||
          url.includes('/auth/exchange') ||
          url.includes('/auth/github');

        if (status === 401 && originalRequest && !originalRequest._retry && !isAuthEndpoint && this.getRefreshToken()) {
          originalRequest._retry = true;
          const newAccessToken = await this.refreshAccessToken();
          if (newAccessToken) {
            originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
            return this.client.request(originalRequest);
          }
        }

        if (status === 401 && !isAuthEndpoint) {
          this.clearAuth();
        }

        const formatted = this.formatError(error);
        if (this.errorHandler && !originalRequest?._silent) {
          this.errorHandler(formatted);
        }
        return Promise.reject(formatted);
      }
    );
  }

  private async refreshAccessToken(): Promise<string | null> {
    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    const refreshToken = this.getRefreshToken();
    if (!refreshToken) return null;

    this.refreshPromise = axios
      .post<{ token: string; refresh_token?: string }>(
        `${API_CONFIG.BASE_URL}${API_CONFIG.ENDPOINTS.AUTH_REFRESH}`,
        { refresh_token: refreshToken },
        { timeout: APP_CONFIG.DEFAULT_TIMEOUT, headers: { 'Content-Type': 'application/json' } }
      )
      .then((response) => {
        const { token, refresh_token } = response.data || {};
        if (!token) return null;
        this.setToken(token);
        if (refresh_token) {
          this.setRefreshToken(refresh_token);
        }
        return token;
      })
      .catch(() => {
        this.clearAuth();
        return null;
      })
      .finally(() => {
        this.refreshPromise = null;
      });

    return this.refreshPromise;
  }

  public setErrorHandler(handler?: (error: ApiError) => void): void {
    this.errorHandler = handler;
  }

  private formatError(error: any): ApiError {
    if (error.response) {
      return {
        message: error.response.data?.message || error.response.data?.error || 'Server error',
        status: error.response.status,
        details: error.response.data,
      };
    }

    if (error.request) {
      return {
        message: 'Network error - please check your connection',
        status: 0,
      };
    }

    return {
      message: error.message || 'An unexpected error occurred',
      status: -1,
    };
  }

  // Auth token management
  public setToken(token: string): void {
    localStorage.setItem(APP_CONFIG.TOKEN_KEY, token);
  }

  public getToken(): string | null {
    return localStorage.getItem(APP_CONFIG.TOKEN_KEY);
  }

  public setRefreshToken(token: string): void {
    localStorage.setItem(APP_CONFIG.REFRESH_TOKEN_KEY, token);
  }

  public getRefreshToken(): string | null {
    return localStorage.getItem(APP_CONFIG.REFRESH_TOKEN_KEY);
  }

  public clearAuth(): void {
    localStorage.removeItem(APP_CONFIG.TOKEN_KEY);
    localStorage.removeItem(APP_CONFIG.REFRESH_TOKEN_KEY);
    localStorage.removeItem(APP_CONFIG.USER_KEY);
  }

  public isAuthenticated(): boolean {
    return !!this.getToken();
  }

  // HTTP methods
  public async get<T>(url: string, config?: ApiRequestConfig): Promise<ApiResponse<T>> {
    const response: AxiosResponse<T> = await this.client.get(url, config);
    return {
      data: response.data,
      status: response.status,
    };
  }

  public async post<T>(url: string, data?: any, config?: ApiRequestConfig): Promise<ApiResponse<T>> {
    const response: AxiosResponse<T> = await this.client.post(url, data, config);
    return {
      data: response.data,
      status: response.status,
    };
  }

  public async put<T>(url: string, data?: any, config?: ApiRequestConfig): Promise<ApiResponse<T>> {
    const response: AxiosResponse<T> = await this.client.put(url, data, config);
    return {
      data: response.data,
      status: response.status,
    };
  }

  public async delete<T>(url: string, config?: ApiRequestConfig): Promise<ApiResponse<T>> {
    const response: AxiosResponse<T> = await this.client.delete(url, config);
    return {
      data: response.data,
      status: response.status,
    };
  }

  // Health check (silent so caller controls warning UX)
  public async health(): Promise<boolean> {
    try {
      await this.get(API_CONFIG.ENDPOINTS.HEALTH, { _silent: true });
      return true;
    } catch {
      return false;
    }
  }
}

// Export singleton instance
export const apiClient = new ApiClient();
