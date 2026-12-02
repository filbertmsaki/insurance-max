import { useEffect, useState, type ReactNode } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { RotateCw, ShieldCheck, WifiOff } from 'lucide-react';
import { authorizationApi } from '@/modules/shared/auth/api/authorization';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';

/** Confirm the server-side session before mounting a protected view. */
export function SessionGate() {
  const { pathname } = useLocation();
  const accessToken = useAuthStore((state) => state.accessToken);
  const setAuthorizationContext = useAuthStore((state) => state.setAuthorizationContext);
  const [result, setResult] = useState<{ key: string; ok: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = `${pathname}:${accessToken ?? ''}:${attempt}`;

  useEffect(() => {
    let cancelled = false;
    if (!accessToken) return;

    void authorizationApi.getContext().then((context) => {
      if (!cancelled) {
        setAuthorizationContext(context);
        setResult({ key, ok: true });
      }
    }).catch(() => {
      if (!cancelled) setResult({ key, ok: false });
    });

    return () => { cancelled = true; };
  }, [accessToken, key, setAuthorizationContext]);

  if (!result || result.key !== key) {
    return (
      <GateScreen role="status">
        <div className="relative mx-auto h-16 w-16">
          <span className="absolute inset-0 rounded-full border-4 border-blue-100" aria-hidden="true" />
          <span className="absolute inset-0 animate-spin rounded-full border-4 border-transparent border-t-blue-600 motion-reduce:animate-none" aria-hidden="true" />
          <span className="absolute inset-0 flex items-center justify-center text-blue-600">
            <ShieldCheck className="h-7 w-7" aria-hidden="true" />
          </span>
        </div>
        <h1 className="mt-6 text-lg font-semibold text-slate-900">
          Loading…
        </h1>
        <p className="mt-1.5 text-sm text-slate-500">
          Getting everything ready for you.
        </p>
      </GateScreen>
    );
  }
  if (!result.ok) {
    return (
      <GateScreen role="alert">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-amber-50 text-amber-600 ring-4 ring-amber-100/70">
          <WifiOff className="h-7 w-7" aria-hidden="true" />
        </div>
        <h1 className="mt-6 text-lg font-semibold text-slate-900">
          Something went wrong
        </h1>
        <p className="mt-1.5 text-sm text-slate-500">
          We couldn&apos;t load your account. Please check your connection and try again.
        </p>
        <button
          type="button"
          onClick={() => setAttempt((value) => value + 1)}
          className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
        >
          <RotateCw className="h-4 w-4" aria-hidden="true" />
          Retry
        </button>
      </GateScreen>
    );
  }
  return <Outlet />;
}

/** Full-screen translucent backdrop with a frosted card, shared by the loading and error states. */
function GateScreen({ role, children }: { role: 'status' | 'alert'; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-slate-100/60 px-6 backdrop-blur-sm">
      <div aria-hidden="true" className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-blue-200/40 blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-24 -right-24 h-72 w-72 rounded-full bg-indigo-200/40 blur-3xl" />
      <div
        role={role}
        aria-live={role === 'alert' ? 'assertive' : 'polite'}
        className="relative w-full max-w-xs rounded-3xl border border-white/60 bg-white/70 px-8 py-10 text-center shadow-xl shadow-slate-900/5 backdrop-blur-md"
      >
        {children}
      </div>
    </div>
  );
}
