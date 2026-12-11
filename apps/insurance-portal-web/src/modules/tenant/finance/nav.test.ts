import { expect, it } from 'vitest';
import { canSeeNavLeaf, type NavGroup } from '@/components/layout/nav-config';
import type { AuthUser } from '@/types';
import { financeDestinations, financeDirectory } from './finance-navigation';
import { findFinanceLinks } from './finance-search';
import { buildFinanceNavNodes } from './nav';

const sections = buildFinanceNavNodes().filter(
  (node): node is NavGroup => node.kind === 'group',
);
const links = sections.flatMap((section) => section.children);
const company: AuthUser = {
  id: 'admin',
  email: 'admin@example.com',
  scope: 'company',
  userType: 'COMPANY_ADMIN',
  roles: ['ADMINISTRATOR'],
  permissions: [],
};

it('shows the four finance work areas with distinct, existing destinations', () => {
  expect(sections.map((node) => node.label)).toEqual([
    'Overview',
    'Transactions',
    'Reports',
    'Settings',
  ]);
  expect(sections[0].section).toBe('Finance');
  const paths = links.map((leaf) => leaf.to);
  const destinations = new Set(
    [...financeDestinations, financeDirectory].map((leaf) => leaf.to),
  );
  expect(new Set(paths).size).toBe(paths.length);
  expect(paths.every((path) => destinations.has(path))).toBe(true);
  expect(paths).toContain('/apps/finance/my-expenses');
});

it('keeps detailed document forms in authorized finance search', () => {
  expect(links.some((leaf) => leaf.to.includes('action='))).toBe(false);
  const preparer = {
    ...company,
    permissions: ['finance-foundation:read', 'finance-foundation:prepare'],
  };
  expect(
    findFinanceLinks(preparer, 'supplier invoice').map((leaf) => leaf.to),
  ).toContain('/apps/finance/payables?view=new-document&action=BILL');
});

it('keeps company-only links gated by their existing permission', () => {
  const payable = links.find((leaf) => leaf.to === '/apps/finance/payables')!;
  const reviewer = { ...company, permissions: ['finance-foundation:read'] };
  expect(canSeeNavLeaf(company, payable)).toBe(false);
  expect(canSeeNavLeaf(reviewer, payable)).toBe(true);
  expect(canSeeNavLeaf({ ...reviewer, scope: 'platform' }, payable)).toBe(
    false,
  );
});
