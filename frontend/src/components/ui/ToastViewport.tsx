import React from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import { useMockProtocol } from '@/services/providers/mock/mockStore';
import { cn } from '@/lib/cn';

export const ToastViewport: React.FC = () => {
  const { toasts, dismissToast } = useMockProtocol();

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed right-4 bottom-4 z-50 flex w-full max-w-sm flex-col gap-2 pointer-events-none"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={cn(
            'pointer-events-auto flex items-start gap-2.5 rounded-lg border bg-[var(--bg-surface)] px-3.5 py-3 shadow-[var(--shadow-md)] transition-all duration-150',
            toast.variant === 'success' && 'border-[var(--positive-border)]',
            toast.variant === 'error' && 'border-[var(--negative-border)]',
            toast.variant === 'info' && 'border-[var(--accent-border)]',
          )}
        >
          {toast.variant === 'success' && (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--positive)]" />
          )}
          {toast.variant === 'error' && (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--negative)]" />
          )}
          {toast.variant === 'info' && (
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-primary)]" />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-[var(--text-primary)]">{toast.title}</p>
            {toast.description && (
              <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                {toast.description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => dismissToast(toast.id)}
            aria-label="Dismiss notification"
            className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};
