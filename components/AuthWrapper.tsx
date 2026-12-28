import React, { useEffect, useState, useCallback } from 'react';
import { authService, migrationService, type User, type MigrationStatus } from '../services/index.js';

interface AuthWrapperProps {
  children: (authState: AuthState) => React.ReactNode;
}

export interface AuthState {
  isAuthenticated: boolean;
  user: User | null;
  isLoading: boolean;
  authError: string | null;
  migrationStatus: MigrationStatus | null;
  showMigrationDialog: boolean;
  handleLogin: () => void;
  handleLogout: () => Promise<void>;
  clearSession: () => void;
  handleMigration: () => Promise<void>;
  dismissMigration: () => void;
}

const AuthWrapper: React.FC<AuthWrapperProps> = ({ children }) => {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [migrationStatus, setMigrationStatus] = useState<MigrationStatus | null>(null);
  const [showMigrationDialog, setShowMigrationDialog] = useState<boolean>(false);

  // Initialize authentication state (handling OAuth redirect first)
  useEffect(() => {
    const initializeAuth = async () => {
      setIsLoading(true);
      setAuthError(null);
      try {
        const redirectResult = await authService.handleOAuthRedirect();
        if (redirectResult.error) {
          setAuthError(redirectResult.error);
        }

        let userData: User | null = redirectResult.user;
        if (!userData && authService.isAuthenticated()) {
          userData = await authService.initializeAuth();
        }

        if (userData) {
          setUser(userData);
          setIsAuthenticated(true);

          const migStatus = migrationService.checkMigrationStatus();
          setMigrationStatus(migStatus);
          if (migStatus.needsMigration) {
            setShowMigrationDialog(true);
          }
        } else {
          setIsAuthenticated(false);
          setUser(null);

          const migStatus = migrationService.checkMigrationStatus();
          setMigrationStatus(migStatus);
          if (migStatus.hasLocalData && !migStatus.isAuthenticated) {
            setShowMigrationDialog(true);
          }
        }
      } catch (error) {
        console.error('❌ Auth initialization failed:', error);
        authService.clearAuth();
        setIsAuthenticated(false);
        setUser(null);
      } finally {
        setIsLoading(false);
      }
    };

    initializeAuth();
  }, []);

  const clearSession = useCallback(() => {
    authService.clearAuth();
    setIsAuthenticated(false);
    setUser(null);
    setMigrationStatus(null);
    setShowMigrationDialog(false);
  }, []);

  // Handle login
  const handleLogin = useCallback(() => {
    setAuthError(null);
    authService.startGitHubAuth();
  }, []);

  // Handle logout
  const handleLogout = useCallback(async () => {
    try {
      await authService.logout();
    } catch (error) {
      console.error('❌ Logout failed:', error);
    } finally {
      clearSession();
    }
  }, [clearSession]);

  // Handle migration
  const handleMigration = useCallback(async () => {
    if (!isAuthenticated) {
      handleLogin();
      return;
    }

    try {
      const result = await migrationService.performMigration();

      if (result.success) {
        const newStatus = migrationService.checkMigrationStatus();
        setMigrationStatus(newStatus);
        setShowMigrationDialog(false);

        if (result.migratedProjects > 0) {
          migrationService.cleanupLocalStorage(result.migratedProjectIds);
        }
      } else {
        console.error('❌ Migration failed:', result.errors);
      }
    } catch (error) {
      console.error('❌ Migration error:', error);
    }
  }, [isAuthenticated, handleLogin]);

  // Dismiss migration dialog
  const dismissMigration = useCallback(() => {
    setShowMigrationDialog(false);
  }, []);

  const authState: AuthState = {
    isAuthenticated,
    user,
    isLoading,
    authError,
    migrationStatus,
    showMigrationDialog,
    handleLogin,
    handleLogout,
    clearSession,
    handleMigration,
    dismissMigration,
  };

  return <>{children(authState)}</>;
};

export default AuthWrapper;
