import { NavLink } from 'react-router-dom';
import { cn } from '@/lib/utils';

const destinations = [
  ['Dashboard', '/apps/tiramis/dashboard'],
  ['Failed submissions', '/apps/tiramis/failed'],
  ['Retryable submissions', '/apps/tiramis/retryable'],
  ['Health', '/apps/tiramis/health'],
];

export function TiramisMonitoringNav() {
  return (
    <nav
      aria-label="TIRAMIS monitoring"
      className="flex flex-wrap gap-1 border-b border-slate-200"
    >
      {destinations.map(([label, to]) => (
        <NavLink
          key={to}
          to={to}
          end
          className={({ isActive }) =>
            cn(
              'inline-flex min-h-11 items-center rounded-t-md border-b-2 px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500',
              isActive
                ? 'border-primary-600 text-primary-700'
                : 'border-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900',
            )
          }
        >
          {label}
        </NavLink>
      ))}
    </nav>
  );
}
