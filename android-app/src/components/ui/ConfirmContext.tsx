import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { AlertTriangle, HelpCircle, X } from 'lucide-react';
import { useOverlayBackHandler } from './BackStackContext';

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'warning' | 'default';
}

interface ConfirmContextValue {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}

const ConfirmContext = createContext<ConfirmContextValue | null>(null);

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<ConfirmOptions | null>(null);
  const resolverRef = useRef<((value: boolean) => void) | null>(null);

  const settle = useCallback((result: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setState(null);
    if (resolve) resolve(result);
  }, []);

  const confirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
    if (resolverRef.current) {
      resolverRef.current(false);
    }
    setState(options);
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
    });
  }, []);

  useOverlayBackHandler(Boolean(state), () => settle(false), 'confirm-dialog');

  const value = useMemo(() => ({ confirm }), [confirm]);

  return (
    <ConfirmContext.Provider value={value}>
      {children}
      {state && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="rrn-confirm-title"
          className="fixed inset-0 z-[75] flex items-center justify-center p-4 bg-[var(--rrn-bg-overlay)] backdrop-blur-sm animate-fade-in"
          onClick={() => settle(false)}
        >
          <div
            className="w-full max-w-md rounded-3xl rrn-card-elevated overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-subtle">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 border ${
                    state.tone === 'danger'
                      ? 'bg-[var(--rrn-danger-bg)] border-[var(--rrn-danger-border)] text-[var(--rrn-danger-text)]'
                      : state.tone === 'warning'
                      ? 'bg-[var(--rrn-p2-bg)] border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)]'
                      : 'bg-accent-soft border-accent-border text-accent-text'
                  }`}
                >
                  {state.tone === 'danger' || state.tone === 'warning' ? (
                    <AlertTriangle className="w-5 h-5" />
                  ) : (
                    <HelpCircle className="w-5 h-5" />
                  )}
                </div>
                <h3 id="rrn-confirm-title" className="text-base font-bold text-primary">
                  {state.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => settle(false)}
                aria-label="Đóng"
                className="w-10 h-10 rounded-xl flex items-center justify-center text-muted hover:text-primary hover:bg-surface-subtle transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-5 py-4">
              <p className="text-sm text-secondary whitespace-pre-line leading-relaxed">
                {state.message}
              </p>
            </div>

            <div className="px-5 py-3.5 bg-surface-subtle border-t border-subtle flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => settle(false)}
                className="min-h-[44px] px-4 rounded-xl border border-strong bg-surface text-secondary hover:text-primary text-sm font-semibold transition-colors"
              >
                {state.cancelLabel || 'Hủy'}
              </button>
              <button
                type="button"
                onClick={() => settle(true)}
                className={`min-h-[44px] px-5 rounded-xl text-sm font-bold transition-colors ${
                  state.tone === 'danger'
                    ? 'bg-rose-600 hover:bg-rose-700 text-white'
                    : state.tone === 'warning'
                    ? 'bg-amber-600 hover:bg-amber-700 text-white'
                    : 'bg-accent hover:bg-accent-hover text-accent-fg'
                }`}
              >
                {state.confirmLabel || 'Xác Nhận'}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  if (!ctx) {
    return {
      confirm: async (opts: ConfirmOptions) => window.confirm(`${opts.title}\n\n${opts.message}`),
    };
  }
  return ctx;
}
