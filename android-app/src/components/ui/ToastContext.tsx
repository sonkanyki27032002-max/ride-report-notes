import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastVariant = 'success' | 'error' | 'info' | 'warning';

export interface ToastItem {
  id: number;
  message: string;
  variant: ToastVariant;
}

interface ToastContextValue {
  showToast: (message: string, variant?: ToastVariant, durationMs?: number) => void;
  dismissToast: (id: number) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const seqRef = useRef(1);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, variant: ToastVariant = 'info', durationMs = 3600) => {
      const id = seqRef.current++;
      setToasts((prev) => [...prev.slice(-2), { id, message, variant }]);
      if (durationMs > 0) {
        window.setTimeout(() => {
          setToasts((prev) => prev.filter((t) => t.id !== id));
        }, durationMs);
      }
    },
    []
  );

  const value = useMemo(() => ({ showToast, dismissToast }), [showToast, dismissToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed top-4 right-4 left-4 sm:left-auto sm:w-96 z-[80] flex flex-col gap-2 pointer-events-none pt-safe no-print"
        >
          {toasts.map((item) => {
            const styles =
              item.variant === 'success'
                ? 'bg-[var(--rrn-success-bg)] border-[var(--rrn-success-border)] text-[var(--rrn-success-text)]'
                : item.variant === 'error'
                ? 'bg-[var(--rrn-danger-bg)] border-[var(--rrn-danger-border)] text-[var(--rrn-danger-text)]'
                : item.variant === 'warning'
                ? 'bg-[var(--rrn-p2-bg)] border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)]'
                : 'bg-[var(--rrn-info-bg)] border-[var(--rrn-info-border)] text-[var(--rrn-info-text)]';

            const Icon =
              item.variant === 'success'
                ? CheckCircle2
                : item.variant === 'error' || item.variant === 'warning'
                ? AlertCircle
                : Info;

            return (
              <div
                key={item.id}
                role="status"
                className={`pointer-events-auto flex items-start gap-2.5 px-3.5 py-3 rounded-2xl border shadow-lg text-xs font-semibold animate-fade-in ${styles}`}
              >
                <Icon className="w-4 h-4 shrink-0 mt-0.5" />
                <p className="flex-1 leading-relaxed break-words">{item.message}</p>
                <button
                  type="button"
                  onClick={() => dismissToast(item.id)}
                  aria-label="Đóng thông báo"
                  className="p-1 -m-1 rounded-lg opacity-75 hover:opacity-100 transition-opacity"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return { showToast: () => {}, dismissToast: () => {} };
  }
  return ctx;
}
