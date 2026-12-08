// ASC 3D Takeoff — lightweight toast notifications.
//
// Provides success/error/info toasts for action feedback (create/update/delete, etc.).
// Self-contained (no extra deps): a provider holds the queue, a fixed container renders
// them top-right, and each toast auto-dismisses. Use via useToast().

import React, {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
} from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

const ToastContext = createContext(null);

const VARIANTS = {
  success: { icon: CheckCircle2, ring: 'border-emerald-200', accent: 'text-emerald-600' },
  error: { icon: AlertCircle, ring: 'border-red-200', accent: 'text-red-600' },
  info: { icon: Info, ring: 'border-slate-200', accent: 'text-slate-500' },
};

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const idRef = useRef(0);

  const dismiss = useCallback((id) => {
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (variant, message, { duration = 4000 } = {}) => {
      const id = ++idRef.current;
      setToasts((list) => [...list, { id, variant, message }]);
      if (duration > 0) setTimeout(() => dismiss(id), duration);
      return id;
    },
    [dismiss]
  );

  const toast = useRef({
    success: (msg, opts) => push('success', msg, opts),
    error: (msg, opts) => push('error', msg, opts),
    info: (msg, opts) => push('info', msg, opts),
  }).current;

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div className="pointer-events-none fixed inset-x-3 top-3 z-[100] flex flex-col gap-2 sm:inset-x-auto sm:right-4 sm:top-4 sm:w-full sm:max-w-sm">
        {toasts.map((t) => {
          const variant = VARIANTS[t.variant] ?? VARIANTS.info;
          const Icon = variant.icon;
          return (
            <div
              key={t.id}
              role="status"
              className={`pointer-events-auto flex items-start gap-3 rounded-lg border bg-white px-4 py-3 shadow-lg ${variant.ring}`}
            >
              <Icon className={`mt-0.5 h-5 w-5 flex-shrink-0 ${variant.accent}`} />
              <p className="flex-1 text-sm text-slate-700">{t.message}</p>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                className="text-slate-400 hover:text-slate-600"
                aria-label="Dismiss"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within a <ToastProvider>');
  return ctx;
}

export default ToastContext;
