import type { ButtonHTMLAttributes, ReactNode } from 'react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';

/**
 * Underlined view switcher for finance workspaces. It keeps a real <nav> of
 * buttons (views are driven by the URL), styled like the shared Tabs.
 */
export function ViewTabs({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <nav
      aria-label={label}
      className={cn(
        'flex max-w-full items-center gap-1 overflow-x-auto shadow-[inset_0_-1px_0_var(--color-divider)] [scrollbar-width:none]',
        className,
      )}
    >
      {children}
    </nav>
  );
}

export function ViewTab({
  active,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return (
    <button
      type="button"
      aria-current={active ? 'page' : undefined}
      className={cn(
        'inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap border-b-2 border-transparent px-3 py-2.5 text-[13px] font-medium text-slate-600 transition-colors hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500 disabled:pointer-events-none disabled:opacity-50',
        active && 'border-primary-600 font-semibold text-primary-700',
        className,
      )}
      {...props}
    />
  );
}

/**
 * A small static table on the shared table styles. Place it inside a
 * `SectionCard flush` (or a Card with overflow-hidden).
 */
export function StaticTable({
  columns,
  rows,
  empty = 'No records.',
  caption,
  className,
}: {
  columns: ReactNode[];
  rows: ReactNode[][];
  empty?: string;
  caption?: string;
  className?: string;
}) {
  return (
    <Table className={className}>
      {caption ? <caption className="sr-only">{caption}</caption> : null}
      <TableHeader>
        <TableRow>
          {columns.map((column, index) => (
            <TableHead key={index}>{column}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length ? (
          rows.map((row, index) => (
            <TableRow key={index}>
              {row.map((cell, cellIndex) => (
                <TableCell key={cellIndex}>{cell}</TableCell>
              ))}
            </TableRow>
          ))
        ) : (
          <TableRow className="hover:bg-transparent">
            <TableCell
              colSpan={columns.length}
              className="py-8 text-center text-slate-500"
            >
              {empty}
            </TableCell>
          </TableRow>
        )}
      </TableBody>
    </Table>
  );
}
