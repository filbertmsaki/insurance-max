import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, Info } from 'lucide-react';
import { cn } from '@/lib/utils';
import { AppBarConfig } from '@/components/layout/app-bar/AppBarConfig';
import {
  useShellBreadcrumbs,
  type Crumb,
} from '@/components/layout/breadcrumbs';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';

export interface PageHeaderProps {
  title: string;
  /**
   * Optional context for the page. Shown as a help icon beside the title, not
   * as body text; keep it short and only where the page is not self-explanatory.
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
  className?: string;
}

function toCrumb(crumb: string | Crumb): Crumb {
  return typeof crumb === 'string' ? { label: crumb } : crumb;
}

/**
 * The one header for every page: breadcrumb, title, status and actions.
 * On phones the title moves to the app bar and the actions stay on the page.
 */
export function PageHeader({
  title,
  description,
  action,
  breadcrumbs,
  status,
  meta,
  className,
}: PageHeaderProps) {
  const shellTrail = useShellBreadcrumbs();
  const trail = (
    breadcrumbs === false ? [] : (breadcrumbs ?? shellTrail ?? []).map(toCrumb)
  ).filter((crumb) => crumb.label);
  // The title names the current page, so the trail stops at its parent.
  const parents =
    trail.length && !trail[trail.length - 1].to ? trail.slice(0, -1) : trail;
  const showParents = parents.length > 0;
  const hasParentLink = parents.some((crumb) => crumb.to);
  const hasMobileBar = shellTrail !== null;

  return (
    <header
      className={cn(
        'mb-5 flex min-w-0 flex-col gap-3 lg:flex-row lg:items-end lg:justify-between',
        hasMobileBar &&
          !action &&
          !description &&
          !status &&
          !meta &&
          !hasParentLink &&
          'max-md:hidden',
        className,
      )}
    >
      {hasMobileBar && <AppBarConfig title={title} />}
      <div
        className={cn(
          'min-w-0',
          hasMobileBar &&
            !description &&
            !status &&
            !meta &&
            !hasParentLink &&
            'max-md:hidden',
        )}
      >
        {showParents ? (
          <nav
            aria-label="Breadcrumb"
            className={cn(
              'mb-1',
              hasMobileBar && !hasParentLink && 'max-md:hidden',
            )}
          >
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
                      className="inline-flex min-w-0 items-center rounded-sm hover:text-slate-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 max-md:min-h-11"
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
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1
            className={cn(
              'min-w-0 break-words text-xl font-semibold leading-7 text-slate-900',
              hasMobileBar && 'max-md:hidden',
            )}
          >
            {title}
          </h1>
          {description ? (
            <TooltipProvider delayDuration={200}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label={`About ${title}`}
                    className="grid h-11 w-11 place-items-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 md:h-6 md:w-6"
                  >
                    <Info className="h-4 w-4" aria-hidden="true" />
                  </button>
                </TooltipTrigger>
                <TooltipContent className="max-w-xs leading-5">
                  {description}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          ) : null}
          {status}
        </div>
        {meta ? (
          <div className="mt-0.5 break-words text-[13px] text-slate-500">
            {meta}
          </div>
        ) : null}
      </div>
      {action ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2 max-md:[&>*]:flex-1 md:justify-end lg:max-w-2/3">
          {action}
        </div>
      ) : null}
    </header>
  );
}
