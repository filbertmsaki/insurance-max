import { expect, it } from 'vitest';
import type { NavGroup, NavLeaf } from '@/components/layout/nav-config';
import { financeDestinations, financeDirectory } from './finance-navigation';
import { buildFinanceNavNodes, buildMyExpensesNavNodes } from './nav';

const nodes = [...buildFinanceNavNodes(), ...buildMyExpensesNavNodes()];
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

it('opens a Finance section with a dashboard and ends with every finance task', () => {
  const finance = buildFinanceNavNodes();
  expect(finance[0]).toMatchObject({
    kind: 'link',
    section: 'Finance',
    label: 'Finance Dashboard',
    to: '/apps/finance/dashboard',
  });
  expect(finance.at(-1)).toMatchObject({
    kind: 'link',
    label: 'All Finance Tasks',
    to: '/apps/finance',
    end: true,
  });
});

it('shows short, flat dropdowns without nested sub-sections', () => {
  const visible = groups.filter((group) => sidebarLinks(group).length > 0);
  expect(visible.map((group) => group.label)).toEqual([
    'Receivables',
    'Payables',
    'Cash & Bank',
    'General Ledger',
    'Fixed Assets',
    'Reports & Planning',
    'Insurance Finance',
    'Audit & Compliance',
    'Finance Setup',
  ]);
  for (const group of visible) {
    expect(sidebarLinks(group).length).toBeLessThanOrEqual(6);
  }
  expect(leaves.every((leaf) => leaf.subgroup === undefined)).toBe(true);
});

it('keeps create actions out of the sidebar but searchable', () => {
  const actions = leaves.filter(
    (leaf) => leaf.to.includes('view=new-document') || leaf.to.endsWith('/new'),
  );
  expect(actions.length).toBeGreaterThan(0);
  expect(actions.every((leaf) => leaf.directoryOnly)).toBe(true);
});

it('keeps the previous name searchable when a link is renamed', () => {
  const journals = leaves.find((leaf) => leaf.to === '/apps/finance/journals');
  expect(journals?.label).toBe('Journals');
  expect(journals?.keywords).toContain('Journal register');
});
