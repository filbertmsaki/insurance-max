import {
  Banknote,
  BookOpen,
  Boxes,
  ClipboardCheck,
  FileBarChart,
  HandCoins,
  LayoutDashboard,
  LayoutGrid,
  Receipt,
  Settings2,
  Shield,
  Wallet,
} from 'lucide-react';
import type {
  NavGroup,
  NavLeaf,
  NavNode,
} from '@/components/layout/nav-config';
import { financeDestinations, financeDirectory } from './finance-navigation';

const base = '/apps/finance/';

type SidebarLink = [to: string, label: string];

interface SidebarGroup {
  label: string;
  icon: NavLeaf['icon'];
  /** Priority links shown first in the dropdown. */
  links: SidebarLink[];
}

const DASHBOARD = 'Finance Dashboard';
const MY_EXPENSES = 'My Expenses';

/** Finance dropdowns in the order people use them: daily work first, setup last. */
const GROUPS: SidebarGroup[] = [
  {
    label: 'Receivables',
    icon: HandCoins,
    links: [
      [base + 'receivables', 'Customer Balances'],
      [base + 'invoices', 'Invoices'],
      [base + 'payments', 'Payments'],
      [base + 'receipts', 'Receipts'],
      [base + 'refunds', 'Refunds'],
      [base + 'receivables?view=collections', 'Collections'],
    ],
  },
  {
    label: 'Payables',
    icon: Receipt,
    links: [
      [base + 'payables', 'Suppliers & Bills'],
      [base + 'payables?view=payment-schedule', 'Payment Schedule'],
      [base + 'payables?view=statements-and-aging', 'Statements & Aging'],
    ],
  },
  {
    label: 'Cash & Bank',
    icon: Banknote,
    links: [
      [base + 'cash-bank', 'Cash & Bank Overview'],
      [base + 'reconciliation', 'Payment Reconciliation'],
      [base + 'cash-bank?view=review-and-history', 'Document Review'],
    ],
  },
  {
    label: 'General Ledger',
    icon: BookOpen,
    links: [
      [base + 'journals', 'Journals'],
      [base + 'trial-balance', 'Trial Balance'],
      [base + 'general-ledger?view=approvals', 'Journal Approvals'],
      [base + 'general-ledger', 'Ledger Workspace'],
    ],
  },
  {
    label: 'Fixed Assets',
    icon: Boxes,
    links: [
      [base + 'fixed-assets', 'Asset Register'],
      [base + 'fixed-assets?view=depreciation', 'Depreciation'],
      [base + 'fixed-assets?view=reports', 'Asset Reports'],
    ],
  },
  {
    label: 'Reports & Planning',
    icon: FileBarChart,
    links: [
      [base + 'financial-reporting', 'Financial Statements'],
      [base + 'budgeting', 'Budgets & Forecasts'],
      [base + 'tax-and-statutory', 'Tax & Statutory'],
      [base + 'period-closing', 'Period Closing'],
    ],
  },
  {
    label: 'Insurance Finance',
    icon: Shield,
    links: [
      [base + 'insurance-accounting', 'Insurance Accounting'],
      [base + 'commission-accruals', 'Commission Accruals'],
      [base + 'commission-payments', 'Commission Payments'],
      ['/apps/reinsurance', 'Reinsurance'],
    ],
  },
  {
    label: 'Audit & Compliance',
    icon: ClipboardCheck,
    links: [
      [base + 'assurance', 'Finance Assurance'],
      [base + 'audit-engagements', 'My Assigned Audits'],
    ],
  },
  {
    label: 'Finance Setup',
    icon: Settings2,
    links: [
      [base + 'setup', 'Accounting Setup'],
      [base + 'foundation', 'Foundation Review'],
      [base + 'integrations', 'Integrations'],
      [base + 'events', 'Event Monitoring'],
    ],
  },
];

/**
 * Where each Finance directory area's remaining tasks live in the sidebar.
 */
const AREA_HOME: Record<string, string> = {
  'Finance dashboard': DASHBOARD,
  'Financial integration': 'Finance Setup',
  'Accounting setup': 'Finance Setup',
  'General ledger': 'General Ledger',
  'Accounts payable and expenses': 'Payables',
  'Accounts receivable': 'Receivables',
  'Fixed assets': 'Fixed Assets',
  'Cash and bank': 'Cash & Bank',
  'Financial reporting': 'Reports & Planning',
  'Budgeting and forecasting': 'Reports & Planning',
  'Tax and statutory management': 'Reports & Planning',
  'Financial period closing': 'Reports & Planning',
  'Insurance accounting': 'Insurance Finance',
  'Compliance and audit': 'Audit & Compliance',
  'Insurance and operations': 'Insurance Finance',
  'Employee self-service': MY_EXPENSES,
};

const DASHBOARD_PATH = base + 'dashboard';
const MY_EXPENSES_PATH = base + 'my-expenses';

function rename(leaf: NavLeaf, label: string, icon = leaf.icon): NavLeaf {
  return {
    ...leaf,
    label,
    icon,
    subgroup: undefined,
    directoryOnly: false,
    keywords:
      label === leaf.label
        ? leaf.keywords
        : [leaf.label, ...(leaf.keywords ?? [])],
  };
}

function sidebarLeaf(leaf: NavLeaf): NavLeaf {
  return { ...leaf, subgroup: undefined, directoryOnly: false };
}

function findDestination(to: string): NavLeaf {
  const leaf = financeDestinations.find((item) => item.to === to);
  if (!leaf) throw new Error(`Finance menu link has no destination: ${to}`);
  return leaf;
}

/** Build every Finance sidebar node, keeping each finance destination reachable exactly once. */
function buildNodes() {
  const placed = new Map<string, { group: string; leaf: NavLeaf }>();
  for (const group of GROUPS) {
    for (const [to, label] of group.links) {
      placed.set(to, {
        group: group.label,
        leaf: rename(findDestination(to), label),
      });
    }
  }

  const hidden = new Map<string, NavLeaf[]>();
  for (const leaf of financeDestinations) {
    if (
      placed.has(leaf.to) ||
      leaf.to === DASHBOARD_PATH ||
      leaf.to === MY_EXPENSES_PATH
    )
      continue;
    const home = AREA_HOME[leaf.subgroup ?? ''] ?? 'Finance Setup';
    hidden.set(home, [...(hidden.get(home) ?? []), sidebarLeaf(leaf)]);
  }

  const group = (
    label: string,
    icon: NavLeaf['icon'],
    links: NavLeaf[],
  ): NavGroup => ({
    kind: 'group',
    label,
    icon,
    children: [...links, ...(hidden.get(label) ?? [])],
  });

  const finance: NavNode[] = [
    {
      ...group(DASHBOARD, LayoutDashboard, [
        rename(findDestination(DASHBOARD_PATH), 'Dashboard overview', LayoutDashboard),
      ]),
      section: 'Finance',
    },
    ...GROUPS.map(({ label, icon, links }) =>
      group(
        label,
        icon,
        links.map(([to]) => placed.get(to)!.leaf),
      ),
    ),
    group(MY_EXPENSES, Wallet, [
      rename(findDestination(MY_EXPENSES_PATH), 'Expenses overview', Wallet),
    ]),
    {
      ...rename(financeDirectory, 'All Finance Tasks', LayoutGrid),
      end: true,
    },
  ];

  return { finance };
}

const nodes = buildNodes();

/** The Finance sidebar section: dashboard, task dropdowns, and a link to every finance task. */
export function buildFinanceNavNodes(): NavNode[] {
  return nodes.finance;
}
