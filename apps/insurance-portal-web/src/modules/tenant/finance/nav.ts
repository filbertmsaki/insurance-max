import {
  HandCoins,
  LayoutDashboard,
  FileBarChart,
  Settings2,
} from 'lucide-react';
import type {
  NavGroup,
  NavLeaf,
  NavNode,
} from '@/components/layout/nav-config';
import { financeDestinations, financeDirectory } from './finance-navigation';

const base = '/apps/finance';
const catalog = new Map(financeDestinations.map((leaf) => [leaf.to, leaf]));

function task(path: string, label?: string): NavLeaf {
  const to = base + '/' + path;
  const leaf = catalog.get(to);
  if (!leaf)
    throw new Error(`Finance navigation destination is missing: ${to}`);
  return { ...leaf, label: label ?? leaf.label, directoryOnly: false };
}

const finance: NavGroup[] = [
  {
    kind: 'group',
    section: 'Finance',
    label: 'Overview',
    icon: LayoutDashboard,
    children: [
      task('dashboard', 'Dashboard'),
      task('dashboard?view=approvals', 'Approvals'),
      { ...financeDirectory, label: 'Find a finance task', end: true },
    ],
  },
  {
    kind: 'group',
    label: 'Transactions',
    icon: HandCoins,
    children: [
      task('receivables', 'Receivables'),
      task('invoices', 'Invoices'),
      task('payments'),
      task('receipts', 'Receipts'),
      task('refunds'),
      task('payables', 'Payables'),
      task('cash-bank', 'Cash and bank'),
      task('general-ledger', 'General ledger'),
      task('journals', 'Historical journals'),
      task('commission-accruals', 'Commissions'),
      task('my-expenses', 'My expenses'),
    ],
  },
  {
    kind: 'group',
    label: 'Reports',
    icon: FileBarChart,
    children: [
      task('financial-reporting', 'Financial statements'),
      task('trial-balance'),
      task('tax-and-statutory', 'Tax and statutory'),
      task('period-closing', 'Period close'),
      task('insurance-accounting', 'Insurance accounting'),
    ],
  },
  {
    kind: 'group',
    label: 'Settings',
    icon: Settings2,
    children: [
      task('setup', 'Finance settings'),
      task('foundation', 'Book evidence'),
      task('integrations', 'Connections'),
      task('events', 'Event monitoring'),
    ],
  },
];

export function buildFinanceNavNodes(): NavNode[] {
  return finance;
}
