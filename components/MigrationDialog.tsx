import React, { useState } from 'react';
import { type MigrationStatus } from '../services/index.js';
import { AppIcon, GithubIcon, CheckIcon } from './icons';

interface MigrationDialogProps {
  isOpen: boolean;
  migrationStatus: MigrationStatus | null;
  isAuthenticated: boolean;
  onLogin: () => void;
  onMigrate: () => Promise<void>;
  onDismiss: () => void;
}

const MigrationDialog: React.FC<MigrationDialogProps> = ({
  isOpen,
  migrationStatus,
  isAuthenticated,
  onLogin,
  onMigrate,
  onDismiss,
}) => {
  const [isMigrating, setIsMigrating] = useState(false);

  if (!isOpen || !migrationStatus) return null;

  const handleMigrate = async () => {
    setIsMigrating(true);
    try {
      await onMigrate();
    } finally {
      setIsMigrating(false);
    }
  };

  const getDialogContent = () => {
    if (!migrationStatus.hasLocalData) {
      return {
        title: 'Welcome to CogniCraft',
        message: 'Your visual planning workspace is ready with cloud sync enabled.',
        primaryAction: null,
        secondaryAction: 'Get Started',
      };
    }

    if (!isAuthenticated) {
      return {
        title: 'Local Projects Found',
        message: 'Continue locally in your browser, or sign in with GitHub to sync your projects to PostgreSQL.',
        primaryAction: 'Sign In with GitHub',
        secondaryAction: 'Continue Offline',
      };
    }

    if (migrationStatus.needsMigration) {
      return {
        title: 'Sync Local Projects',
        message: 'We found existing browser projects ready to import into your cloud account.',
        primaryAction: 'Migrate Projects',
        secondaryAction: 'Skip for Now',
      };
    }

    return {
      title: 'Sync Complete',
      message: 'Your projects are now stored in your cloud account.',
      primaryAction: null,
      secondaryAction: 'Continue',
    };
  };

  const content = getDialogContent();

  return (
    <div className="fixed inset-0 bg-[#050608]/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-[#12141B] rounded-2xl p-6 max-w-sm w-full border border-white/[0.1] shadow-[0_24px_64px_rgba(0,0,0,0.72)] animate-fadeInScaleUp">
        <div className="text-center">
          <div className="mx-auto flex items-center justify-center w-11 h-11 rounded-xl bg-white/[0.04] border border-white/[0.08] mb-4">
            {migrationStatus.hasLocalData ? (
              <AppIcon className="w-7 h-7" />
            ) : (
              <CheckIcon className="w-5 h-5 text-emerald-400" />
            )}
          </div>

          <h3 className="text-[16px] font-semibold text-[#F3F4F6] tracking-tight">
            {content.title}
          </h3>

          <p className="text-[12.5px] text-[#9CA3B2] mt-2 leading-relaxed">
            {content.message}
          </p>

          <div className="flex flex-col gap-2 mt-6">
            {content.primaryAction && (
              <button
                type="button"
                onClick={isAuthenticated ? handleMigrate : onLogin}
                disabled={isMigrating}
                className="w-full py-2.5 px-4 rounded-lg bg-[#F3F4F6] hover:bg-white text-[#0B0C0F] text-[12.5px] font-semibold transition-colors disabled:opacity-50 inline-flex items-center justify-center gap-2"
              >
                {!isAuthenticated && <GithubIcon className="w-4 h-4" />}
                <span>{isMigrating ? 'Migrating...' : content.primaryAction}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onDismiss}
              className="w-full py-2 px-4 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[12.5px] font-medium text-[#C5CBD8] hover:text-white transition-colors"
            >
              {content.secondaryAction}
            </button>
          </div>

          {migrationStatus.hasLocalData && (
            <p className="text-[11px] text-[#646C7E] mt-4">
              Your local data remains safely stored in this browser.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

export default MigrationDialog;
