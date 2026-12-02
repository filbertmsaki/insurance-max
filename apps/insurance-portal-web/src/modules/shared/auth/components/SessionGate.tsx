import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { LoaderCircle, ShieldCheck } from 'lucide-react';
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
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-6 py-12">
        <div role="status" aria-live="polite" className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white px-8 py-10 text-center shadow-sm">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-blue-50 text-blue-600">
            <ShieldCheck className="h-8 w-8" aria-hidden="true" />
          </div>
          <h1 className="mt-6 text-lg font-semibold text-slate-900">
            Checking your session
          </h1>
          <p className="mt-2 text-sm text-slate-500">
            Please wait while we verify your access.
          </p>
          <LoaderCircle className="mx-auto mt-6 h-6 w-6 animate-spin text-blue-600 motion-reduce:animate-none" aria-hidden="true" />
        </div>
      </div>
    );
  }
  if (!result.ok) {
    return (
      <div role="alert" className="p-6">
        <p>Unable to verify your session. Please try again.</p>
        <button type="button" onClick={() => setAttempt((value) => value + 1)}>
          Retry
        </button>
      </div>
    );
  }
  return <Outlet />;
}
