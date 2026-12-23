import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef } from 'react';

type BackHandler = () => boolean;

interface BackStackContextValue {
  registerBackHandler: (id: string, handler: BackHandler) => () => void;
  handleHardwareBack: () => boolean;
}

const BackStackContext = createContext<BackStackContextValue | null>(null);

export function BackStackProvider({ children }: { children: React.ReactNode }) {
  const stackRef = useRef<Array<{ id: string; handler: BackHandler }>>([]);

  const registerBackHandler = useCallback((id: string, handler: BackHandler) => {
    stackRef.current = stackRef.current.filter((item) => item.id !== id);
    stackRef.current.push({ id, handler });
    return () => {
      stackRef.current = stackRef.current.filter((item) => item.id !== id);
    };
  }, []);

  const handleHardwareBack = useCallback((): boolean => {
    for (let i = stackRef.current.length - 1; i >= 0; i--) {
      if (stackRef.current[i].handler()) {
        return true;
      }
    }
    return false;
  }, []);

  const value = useMemo(
    () => ({ registerBackHandler, handleHardwareBack }),
    [registerBackHandler, handleHardwareBack]
  );

  return <BackStackContext.Provider value={value}>{children}</BackStackContext.Provider>;
}

export function useBackStack() {
  const ctx = useContext(BackStackContext);
  if (!ctx) {
    return {
      registerBackHandler: () => () => {},
      handleHardwareBack: () => false,
    };
  }
  return ctx;
}

/**
 * Registers a modal/overlay handler on the LIFO Android hardware Back button stack
 * and also closes on Escape key for desktop Web users.
 */
export function useOverlayBackHandler(isOpen: boolean, onClose: () => void, idPrefix = 'overlay') {
  const { registerBackHandler } = useBackStack();
  const idRef = useRef(`${idPrefix}-${Math.random().toString(36).slice(2, 8)}`);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    const unregister = registerBackHandler(idRef.current, () => {
      onCloseRef.current();
      return true;
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      unregister();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, registerBackHandler]);
}
