import React from 'react';
import { XMarkIcon } from './icons';

export type ToastType = 'info' | 'success' | 'warning' | 'error';

export interface ToastMessage {
  id: string;
  type: ToastType;
  title: string;
  description?: string;
}

interface ToastProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

const dotStyles: Record<ToastType, string> = {
  info: 'bg-accent',
  success: 'bg-emerald-400',
  warning: 'bg-amber-400',
  error: 'bg-rose-400',
};

const Toast: React.FC<ToastProps> = ({ toasts, onDismiss }) => {
  if (!toasts.length) return null;

  return (
    <div className="fixed bottom-5 right-5 z-[60] flex flex-col gap-2 max-w-sm">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="rounded-xl bg-[#151720]/96 backdrop-blur-md border border-white/[0.1] px-3.5 py-3 shadow-[0_14px_36px_rgba(0,0,0,0.58)] animate-fadeIn"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <span className={`w-2 h-2 rounded-full mt-1.5 flex-shrink-0 ${dotStyles[toast.type]}`} />
              <div className="min-w-0">
                <p className="text-[12.5px] font-semibold text-[#F3F4F6]">{toast.title}</p>
                {toast.description && (
                  <p className="text-[11.5px] text-[#9CA3B2] mt-0.5 leading-relaxed">{toast.description}</p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              className="p-0.5 text-[#646C7E] hover:text-white rounded transition-colors flex-shrink-0"
              aria-label="Dismiss notification"
            >
              <XMarkIcon className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
};

export default Toast;
