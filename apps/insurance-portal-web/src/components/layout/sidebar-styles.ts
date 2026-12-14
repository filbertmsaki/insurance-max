import { cn } from '@/lib/utils';

// Shared link styling so the portal shell can reuse the exact same look.
export function sidebarLinkClass(isActive: boolean) {
  return cn(
    'group mx-2 flex items-center gap-3 rounded-md px-3 py-2 text-[14px] font-medium transition-colors duration-150 outline-none',
    'focus-visible:bg-white/10',
    isActive
      ? 'bg-white/12 text-white'
      : 'text-sidebar-item hover:bg-white/5 hover:text-white',
  );
}
