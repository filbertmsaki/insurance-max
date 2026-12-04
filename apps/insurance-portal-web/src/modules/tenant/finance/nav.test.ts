import { expect, it } from 'vitest';
import type { NavGroup, NavLeaf } from '@/components/layout/nav-config';
import { canSeeNavLeaf } from '@/components/layout/nav-config';
import type { AuthUser } from '@/types';
import { financeDestinations, financeDirectory } from './finance-navigation';
import { buildFinanceNavNodes } from './nav';

const nodes = buildFinanceNavNodes();
const leaves = nodes.flatMap((node): NavLeaf[] =>
  node.kind === 'group' ? node.children : [node],
);
const groups = nodes.filter((node): node is NavGroup => node.kind === 'group');
const sidebarLinks = (group: NavGroup) =>
  group.children.filter((leaf) => !leaf.directoryOnly);

it('keeps every finance destination reachable exactly once', () => {
  const paths = leaves.map((leaf) => leaf.to);
  expect(new Set(paths).size).toBe(paths.length);
  expect([...paths].sort()).toEqual(
    [financeDirectory, ...financeDestinations].map((leaf) => leaf.to).sort(),
  );
});

it('uses assigned permissions for company administrator sidebar visibility', () => {
  const admin: AuthUser = {
    id: 'admin',
    email: 'admin@example.com',
    scope: 'company',
    userType: 'COMPANY_ADMIN',
    roles: ['ADMINISTRATOR'],
    permissions: [],
  };
  const restricted = leaves.find(
    (leaf) => leaf.to === '/apps/finance/payables',
  )!;
  expect(canSeeNavLeaf(admin, restricted)).toBe(false);
  expect(
    canSeeNavLeaf(
      { ...admin, permissions: ['finance-foundation:read'] },
      restricted,
    ),
  ).toBe(true);
  expect(
    canSeeNavLeaf(
      { ...admin, scope: 'platform', permissions: ['finance-foundation:read'] },
      restricted,
    ),
  ).toBe(false);
});

it('opens a Finance section with a dashboard and ends with every finance task', () => {
  const finance = buildFinanceNavNodes();
  expect(finance[0]).toMatchObject({
    kind: 'group',
    section: 'Finance',
    label: 'Finance Dashboard',
  });
  expect((finance[0] as NavGroup).children[0]).toMatchObject({
    label: 'Dashboard overview',
    to: '/apps/finance/dashboard',
  });
  expect(finance.at(-1)).toMatchObject({
    kind: 'link',
    label: 'All Finance Tasks',
    to: '/apps/finance',
    end: true,
  });
});

it('shows dashboard and expenses only once at the top level', () => {
  for (const label of ['Finance Dashboard', 'My Expenses']) {
    expect(nodes.filter((node) => node.label === label)).toHaveLength(1);
  }
  expect(groups.find((group) => group.label === 'My Expenses')?.children[0]).toMatchObject({
    label: 'Expenses overview',
    to: '/apps/finance/my-expenses',
  });
});

it('shows all finance destinations in sidebar dropdowns', () => {
  const visible = groups.filter((group) => sidebarLinks(group).length > 0);
  expect(visible.map((group) => group.label)).toEqual([
    'Finance Dashboard',
    'Receivables',
    'Payables',
    'Cash & Bank',
    'General Ledger',
    'Fixed Assets',
    'Reports & Planning',
    'Insurance Finance',
    'Audit & Compliance',
    'Finance Setup',
    'My Expenses',
  ]);
  expect(leaves.every((leaf) => !leaf.directoryOnly)).toBe(true);
  expect(leaves.every((leaf) => leaf.subgroup === undefined)).toBe(true);
});

it('shows create actions in the sidebar', () => {
  const actions = leaves.filter(
    (leaf) => leaf.to.includes('view=new-document') || leaf.to.endsWith('/new'),
  );
  expect(actions.length).toBeGreaterThan(0);
  expect(actions.every((leaf) => !leaf.directoryOnly)).toBe(true);
});

it('keeps the previous name searchable when a link is renamed', () => {
  const journals = leaves.find((leaf) => leaf.to === '/apps/finance/journals');
  expect(journals?.label).toBe('Journals');
  expect(journals?.keywords).toContain('Journal register');
});
