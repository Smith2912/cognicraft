import React from 'react';
import { AppIcon } from '../icons';

const LoadingScreen: React.FC = () => {
  return (
    <div className="min-h-screen bg-[#0B0C0F] flex items-center justify-center">
      <div className="flex flex-col items-center gap-4 text-center">
        <div className="relative">
          <AppIcon className="w-11 h-11" />
          <div className="absolute -inset-2 rounded-2xl border border-accent/30 animate-pulse" />
        </div>
        <div>
          <h2 className="text-[14px] font-semibold text-[#F3F4F6] tracking-tight">CogniCraft</h2>
          <p className="text-[12px] text-[#646C7E] mt-0.5">Loading workspace…</p>
        </div>
      </div>
    </div>
  );
};

export default LoadingScreen;
