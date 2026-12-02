import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

const ToastContext = createContext<((message: string, error?: boolean) => void) | null>(null);

export function Toast({ message, error, testId }: { message: string; error?: boolean; testId?: string }) {
  return <div className="ui-toast" role={error ? 'alert' : 'status'} data-testid={testId}>{message}</div>;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<{ message: string; error?: boolean } | null>(null);
  const showToast = useCallback((message: string, error?: boolean) => setNotice({ message, error }), []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  return (
    <ToastContext.Provider value={showToast}>
      {children}
      {notice && <div className="ui-toast-region"><Toast {...notice} /></div>}
    </ToastContext.Provider>
  );
}

export function useToast() {
  const showToast = useContext(ToastContext);
  if (!showToast) throw new Error('useToast requires ToastProvider');
  return showToast;
}
