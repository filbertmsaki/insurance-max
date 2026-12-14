import { createContext, useContext } from 'react';
import { useLocation } from 'react-router-dom';
import { isNavLinkActive } from './sidebar-navigation';
import { NAV_NODES, type NavLeaf } from './nav-config';

export interface Crumb {
  label: string;
  /** Present when the crumb leads somewhere other than the current page. */
  to?: string;
}

// Routes that are not in the sidebar but still deserve a friendly trail.
const EXTRA_ROUTES: [string, string[]][] = [
  ['/apps/settings/profile', ['Settings', 'Profile']],
  ['/apps/customer', ['Customer Portal']],
  // Listed before nav entries so it wins over the bare "Dashboard" leaf.
  ['/apps/underwrite/dashboard', ['Underwrite', 'Dashboard']],
];

interface RouteEntry {
  to: string;
  crumbs: string[];
}

const ROUTE_ENTRIES: RouteEntry[] = [
  ...EXTRA_ROUTES.map(([to, crumbs]) => ({ to, crumbs })),
  ...NAV_NODES.flatMap((node): RouteEntry[] =>
    node.kind === 'link'
      ? [{ to: node.to, crumbs: [node.label] }]
      : node.children.map((leaf: NavLeaf) => ({
          to: leaf.to,
          crumbs: [
            ...new Set(
              [node.label, leaf.subgroup, leaf.label].filter(
                (part): part is string => !!part,
              ),
            ),
          ],
        })),
  ),
]
  // Longest path first so the most specific route wins.
  .sort((a, b) => b.to.length - a.to.length);

function describeRemainder(remainder: string): string | null {
  const segments = remainder.split('/').filter(Boolean);
  if (!segments.length) return null;
  const last = segments[segments.length - 1];
  if (last === 'new' || last === 'create') return 'New';
  if (last === 'edit') return 'Edit';
  return 'Details';
}

/**
 * Breadcrumb trail for the current route, derived from the sidebar config.
 * When the page sits below a menu destination (a detail, new or edit page),
 * that destination's crumb links back to it.
 */
export function useBreadcrumbTrail(): Crumb[] {
  const { pathname, search } = useLocation();
  const match = ROUTE_ENTRIES.find(({ to }) =>
    isNavLinkActive(pathname, search, to),
  );
  if (!match) return [{ label: 'Dashboard' }];
  const extra = describeRemainder(
    pathname.slice(match.to.split('?')[0].length),
  );
  const crumbs: Crumb[] = match.crumbs.map((label) => ({ label }));
  if (!extra) return crumbs;
  crumbs[crumbs.length - 1] = { ...crumbs[crumbs.length - 1], to: match.to };
  return [...crumbs, { label: extra }];
}

/** Breadcrumb labels for the current route. */
export function useBreadcrumb(): string[] {
  return useBreadcrumbTrail().map((crumb) => crumb.label);
}

const GENERIC_CRUMBS = new Set(['Details', 'New', 'Edit']);

/** A readable page title from a breadcrumb trail ("Policy Details", "New Customer"). */
export function titleFor(crumbs: string[]) {
  const last = crumbs[crumbs.length - 1] ?? '';
  if (!GENERIC_CRUMBS.has(last) || crumbs.length < 2) return last;
  const parent = crumbs[crumbs.length - 2];
  return last === 'Details' ? `${parent} Details` : `${last} ${parent}`;
}

/** The trail the current shell supplies to page headers. */
export const BreadcrumbContext = createContext<Crumb[] | null>(null);

export function useShellBreadcrumbs(): Crumb[] | null {
  return useContext(BreadcrumbContext);
}
