import type { ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ChevronRight, Info } from 'lucide-react';
import { cn } from '@/lib/utils';
import { AppBarConfig } from '@/components/layout/app-bar/AppBarConfig';
import { IconButton } from '@/components/ui/icon-button';
import {
  useShellBreadcrumbs,
  type Crumb,
} from '@/components/layout/breadcrumbs';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';

export interface PageHeaderProps {
  title: string;
  /**
   * Optional context for the page. Shown behind an info button beside the
   * title (in the app bar on phones), not as body text; keep it short.
   */
  description?: ReactNode;
  /** Page-level actions, aligned right. The primary action goes last. */
  action?: ReactNode;
  /**
   * Trail shown above the title. Defaults to the shell's trail for the
   * current route; pass `false` to hide it. The current page is not repeated.
   */
  breadcrumbs?: Array<string | Crumb> | false;
  /** A status badge shown beside the title. */
  status?: ReactNode;
  /** Secondary line under the title, such as a record number or owner. */
  meta?: ReactNode;
  /**
   * The back button. By default it returns to the previous page in the app
   * and, when the user opened this page directly, to the parent page from
   * the breadcrumb trail.
   * - a path: the page to go to when there is no previous page; also marks
   *   the page as a sub-page (back arrow in the phone app bar);
   * - a function: replaces the default behaviour;
   * - `false`: no back button.
   */
  back?: string | (() => void) | false;
  className?: string;
}

function toCrumb(crumb: string | Crumb): Crumb {
  return typeof crumb === 'string' ? { label: crumb } : crumb;
}

/** True when this tab has an earlier entry in the app's own history. */
function hasPreviousPage() {
  if (typeof window === 'undefined') return false;
  const state = window.history.state as { idx?: number } | null;
  return (state?.idx ?? 0) > 0;
}

function DescriptionButton({
  title,
  description,
  className,
}: {
  title: string;
  description: ReactNode;
  className?: string;
}) {
  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={`About ${title}`}
            className={cn(
              'grid h-6 w-6 shrink-0 place-items-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500',
              className,
            )}
          >
            <Info className="h-4 w-4" aria-hidden="true" />
          </button>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs leading-5">
          {description}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** Phones: the description opens on tap from the app bar. */
function AppBarDescription({
  title,
  description,
}: {
  title: string;
  description: ReactNode;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <IconButton aria-label={`About ${title}`}>
          <Info className="h-5 w-5" aria-hidden />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[min(20rem,calc(100vw-2rem))] text-sm leading-5 text-slate-700"
      >
        {description}
      </PopoverContent>
    </Popover>
  );
}

/**
 * The one header for every page: back button, breadcrumb, title, status,
 * details line and actions.
 *
 * Tablet and desktop: breadcrumb above a row with the back button, title and
 * status; the actions sit at the right and wrap below the title when the row
 * runs out of room.
 *
 * Phones (inside the app shell): the title, back arrow and info button live
 * in the app bar, so the page keeps only the status, details line and
 * actions, and nothing at all when the page has none of them. Sub-pages swap
 * the menu button for the back arrow; top-level pages show both.
 */
export function PageHeader({
  title,
  description,
  action,
  breadcrumbs,
  status,
  meta,
  back,
  className,
}: PageHeaderProps) {
  const navigate = useNavigate();
  // Re-render on navigation so the back button follows the history.
  useLocation();
  const shellTrail = useShellBreadcrumbs();
  const trail = (
    breadcrumbs === false ? [] : (breadcrumbs ?? shellTrail ?? []).map(toCrumb)
  ).filter((crumb) => crumb.label);
  // The title names the current page, so the trail stops at its parent.
  const parents =
    trail.length && !trail[trail.length - 1].to ? trail.slice(0, -1) : trail;
  const hasMobileBar = shellTrail !== null;

  // Where "back" leads when there is no earlier page in the app.
  const parentPath =
    typeof back === 'string'
      ? back
      : [...parents, ...(shellTrail ?? [])].reverse().find((crumb) => crumb.to)
          ?.to;
  // A sub-page (detail, new, edit…) swaps the phone menu for a back arrow;
  // a top-level page keeps the menu and shows the back arrow beside it.
  const isSubPage =
    back !== false &&
    (typeof back === 'string' ||
      typeof back === 'function' ||
      !!shellTrail?.some((crumb) => crumb.to));
  const previousPage = hasPreviousPage();
  const showBack =
    back !== false &&
    (typeof back === 'function' || previousPage || !!parentPath);

  const goBack = () => {
    if (typeof back === 'function') back();
    else if (previousPage) navigate(-1);
    else if (parentPath) navigate(parentPath);
  };

  const hasPhoneDetails = !!status || !!meta;
  const hiddenOnPhone = (visible: boolean) =>
    hasMobileBar && !visible && 'max-md:hidden';

  return (
    <header
      className={cn(
        'mb-5 flex min-w-0 flex-col gap-1.5 max-md:mb-4',
        hiddenOnPhone(hasPhoneDetails || !!action),
        className,
      )}
    >
      {hasMobileBar && (
        <AppBarConfig
          variant={isSubPage ? 'inner' : 'root'}
          showBack={!isSubPage && showBack}
          title={title}
          onBack={showBack ? goBack : undefined}
        >
          {description ? (
            <AppBarDescription title={title} description={description} />
          ) : null}
        </AppBarConfig>
      )}

      {parents.length > 0 ? (
        <nav aria-label="Breadcrumb" className={cn(hiddenOnPhone(false))}>
          <ol className="flex flex-wrap items-center gap-1 text-xs text-slate-500">
            {parents.map((crumb, index) => (
              <li
                key={`${crumb.label}-${index}`}
                className="flex min-w-0 items-center gap-1"
              >
                {index > 0 ? (
                  <ChevronRight
                    className="h-3 w-3 shrink-0 text-slate-400"
                    aria-hidden="true"
                  />
                ) : null}
                {crumb.to ? (
                  <Link
                    to={crumb.to}
                    className="inline-flex min-w-0 items-center rounded-sm hover:text-slate-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                  >
                    {crumb.label}
                  </Link>
                ) : (
                  <span className="truncate">{crumb.label}</span>
                )}
              </li>
            ))}
          </ol>
        </nav>
      ) : null}

      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div
          className={cn(
            'flex min-w-0 flex-[1_1_18rem] items-start gap-2.5',
            hiddenOnPhone(hasPhoneDetails),
          )}
        >
          {showBack ? (
            <button
              type="button"
              onClick={goBack}
              aria-label="Back"
              title="Back"
              className={cn(
                'flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 max-md:h-11 max-md:w-11',
                hiddenOnPhone(false),
              )}
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 md:min-h-8">
              <h1
                className={cn(
                  'min-w-0 break-words text-xl font-semibold leading-7 text-slate-900',
                  hiddenOnPhone(false),
                )}
              >
                {title}
              </h1>
              {description ? (
                <DescriptionButton
                  title={title}
                  description={description}
                  className={cn(hiddenOnPhone(false))}
                />
              ) : null}
              {status}
            </div>
            {meta ? (
              <div className="break-words text-[13px] text-slate-500">
                {meta}
              </div>
            ) : null}
          </div>
        </div>
        {action ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2 max-md:w-full max-md:[&>*]:flex-1 md:ml-auto md:justify-end">
            {action}
          </div>
        ) : null}
      </div>
    </header>
  );
}
