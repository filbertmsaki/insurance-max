import { useEffect, useState, type ReactNode } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { RotateCw, WifiOff } from 'lucide-react';
import { authorizationApi } from '@/modules/shared/auth/api/authorization';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { TableSkeleton } from '@/components/shared/ContentStates';
import { Skeleton } from '@/components/ui/skeleton';

/**
 * Confirm the server-side session before mounting protected views.
 *
 * The first check (after login or a full reload) shows a shell skeleton.
 * Once confirmed, page changes re-check in the background: the layout stays mounted,
 * a thin progress bar shows at the top, and a failure shows a small retry banner.
 */
export function SessionGate() {
  const { pathname } = useLocation();
  const accessToken = useAuthStore((state) => state.accessToken);
  const setAuthorizationContext = useAuthStore(
    (state) => state.setAuthorizationContext,
  );
  const sessionRevision = useAuthStore((state) => state.sessionRevision);
  const [confirmedRevision, setConfirmedRevision] = useState<number | null>(
    null,
  );
  const [result, setResult] = useState<{ key: string; ok: boolean } | null>(
    null,
  );
  const [attempt, setAttempt] = useState(0);
  // A refreshed access token does not need a new check; only page changes and retries do.
  const hasToken = Boolean(accessToken);
  const key = sessionRevision + ':' + `${pathname}:${attempt}`;

  useEffect(() => {
    let cancelled = false;
    if (!hasToken) return;

    void authorizationApi
      .getContext()
      .then((context) => {
        if (
          !cancelled &&
          useAuthStore.getState().sessionRevision === sessionRevision
        ) {
          setAuthorizationContext(context);
          setConfirmedRevision(sessionRevision);
          setResult({ key, ok: true });
        }
      })
      .catch(() => {
        if (
          !cancelled &&
          useAuthStore.getState().sessionRevision === sessionRevision
        ) {
          setResult({ key, ok: false });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [key, hasToken, sessionRevision, setAuthorizationContext]);

  const pending = !result || result.key !== key;
  const retry = () => setAttempt((value) => value + 1);

  if (confirmedRevision !== sessionRevision) {
    if (pending) return <InitialLoadingScreen />;
    return <InitialErrorScreen onRetry={retry} />;
  }

  return (
    <>
      {pending && <RouteProgressBar />}
      {!pending && !result.ok && <BackgroundErrorBanner onRetry={retry} />}
      <Outlet />
    </>
  );
}

function InitialLoadingScreen() {
  return (
    <div className="flex h-dvh bg-canvas">
      <div
        className="hidden w-60 shrink-0 space-y-4 border-r border-slate-200 bg-white p-4 md:block"
        aria-hidden="true"
      >
        <Skeleton className="mb-6 h-8 w-32" />
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="h-6 w-full" />
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <div
          className="flex h-15 items-center border-b border-slate-200 bg-white px-4"
          aria-hidden="true"
        >
          <Skeleton className="h-6 w-36" />
        </div>
        <main className="mx-auto max-w-[1680px] space-y-5 px-4 py-5 lg:px-6">
          <p className="sr-only" role="status">
            Loading…
          </p>
          <Skeleton className="h-6 w-48" />
          <TableSkeleton />
        </main>
      </div>
    </div>
  );
}

function InitialErrorScreen({ onRetry }: { onRetry: () => void }) {
  return (
    <GateScreen role="alert">
      <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-amber-50 text-amber-600 ring-4 ring-amber-100/70">
        <WifiOff className="h-7 w-7" aria-hidden="true" />
      </div>
      <h1 className="mt-6 text-lg font-semibold text-slate-900">
        Something went wrong
      </h1>
      <p className="mt-1.5 text-sm text-slate-500">
        We couldn&apos;t load your account. Please check your connection and try
        again.
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
      >
        <RotateCw className="h-4 w-4" aria-hidden="true" />
        Retry
      </button>
    </GateScreen>
  );
}

/** Full-screen translucent backdrop with a frosted card, shared by the first-load states. */
function GateScreen({
  role,
  children,
}: {
  role: 'status' | 'alert';
  children: ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-slate-100/60 px-6 backdrop-blur-sm">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-blue-200/40 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -right-24 h-72 w-72 rounded-full bg-indigo-200/40 blur-3xl"
      />
      <div
        role={role}
        aria-live={role === 'alert' ? 'assertive' : 'polite'}
        className="relative w-full max-w-xs rounded-lg border border-white/60 bg-white/70 px-8 py-10 text-center shadow-xl shadow-slate-900/5 backdrop-blur-md"
      >
        {children}
      </div>
    </div>
  );
}

/** Thin indeterminate bar along the top edge; fades in only if the check takes longer than 200ms. */
function RouteProgressBar() {
  return (
    <div
      role="progressbar"
      aria-label="Loading page"
      className="pointer-events-none fixed inset-x-0 top-0 z-60 h-0.5 overflow-hidden bg-blue-100/60 opacity-0 animate-route-progress-reveal"
    >
      <div className="h-full w-2/5 rounded-full bg-blue-600 animate-route-progress motion-reduce:w-full motion-reduce:animate-none" />
    </div>
  );
}

function BackgroundErrorBanner({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-60 flex justify-center px-4">
      <div
        role="alert"
        className="pointer-events-auto flex items-center gap-3 rounded-lg border border-white/60 bg-white/85 py-2.5 pl-4 pr-2.5 text-sm shadow-lg shadow-slate-900/10 backdrop-blur-md"
      >
        <WifiOff
          className="h-4 w-4 shrink-0 text-amber-600"
          aria-hidden="true"
        />
        <span className="text-slate-700">
          Connection problem. Some information may be out of date.
        </span>
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium text-blue-600 transition-colors hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
          Retry
        </button>
      </div>
    </div>
  );
}
