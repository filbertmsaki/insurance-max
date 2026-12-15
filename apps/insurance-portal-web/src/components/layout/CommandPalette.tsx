import { financeHref } from '@/modules/tenant/finance/finance-navigation';
import { useCallback, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { LogOut, User, KeyRound } from 'lucide-react';
import { toast } from 'sonner';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from '@/components/ui/command';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { authApi } from '@/modules/shared/auth/api/auth';
import {
  NAV_NODES,
  canSeeNavLeaf,
  isNavGroupHidden,
  type NavLeaf,
  type NavGroup,
} from './nav-config';

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { user, refreshToken, logout } = useAuthStore();

  const logoutMutation = useMutation({
    mutationFn: () => authApi.logout(refreshToken ?? ''),
    onSettled: () => {
      logout();
      navigate('/login');
      toast.success('Signed out successfully');
    },
  });

  const [query, setQuery] = useState('');
  const [previousOpen, setPreviousOpen] = useState(open);
  const isLeafVisible = (leaf: NavLeaf) => canSeeNavLeaf(user, leaf);
  if (previousOpen !== open) {
    setPreviousOpen(open);
    if (!open) setQuery('');
  }

  function getVisibleLeaves(group: NavGroup): NavLeaf[] {
    if (isNavGroupHidden(group, user)) return [];

    return group.children.filter(isLeafVisible);
  }

  const navItems: { group: string; leaf: NavLeaf }[] = [];
  for (const node of NAV_NODES) {
    if (node.kind === 'link') {
      if (isLeafVisible(node))
        navItems.push({ group: 'Navigation', leaf: node });
    } else {
      const visible = getVisibleLeaves(node);
      for (const leaf of visible) {
        if (!leaf.directoryOnly || query.trim())
          navItems.push({
            group: leaf.subgroup
              ? node.label + ' / ' + leaf.subgroup
              : node.label,
            leaf,
          });
      }
    }
  }

  const grouped = navItems.reduce<Record<string, NavLeaf[]>>(
    (acc, { group, leaf }) => {
      if (!acc[group]) acc[group] = [];
      acc[group].push(leaf);
      return acc;
    },
    {},
  );

  const runAndClose = useCallback(
    (fn: () => void) => {
      onOpenChange(false);
      fn();
    },
    [onOpenChange],
  );

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder="Search pages and actions…"
      />
      <CommandList>
        <CommandEmpty>No results found.</CommandEmpty>

        {Object.entries(grouped).map(([groupLabel, leaves]) => (
          <CommandGroup key={groupLabel} heading={groupLabel}>
            {leaves.map((leaf) => (
              <CommandItem
                key={leaf.to}
                value={leaf.label + ' ' + leaf.to}
                keywords={[groupLabel, ...(leaf.keywords ?? [])]}
                onSelect={() =>
                  runAndClose(() =>
                    navigate(financeHref(leaf.to, pathname, search)),
                  )
                }
              >
                <leaf.icon className="mr-2 h-4 w-4 text-slate-500" />
                {leaf.label}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}

        <CommandSeparator />

        <CommandGroup heading="Account">
          <CommandItem
            onSelect={() =>
              runAndClose(() => navigate('/apps/settings/profile'))
            }
          >
            <User className="mr-2 h-4 w-4 text-slate-500" />
            My Profile
          </CommandItem>
          <CommandItem
            onSelect={() =>
              runAndClose(() => navigate('/apps/settings/profile?tab=password'))
            }
          >
            <KeyRound className="mr-2 h-4 w-4 text-slate-500" />
            Change Password
          </CommandItem>
          <CommandItem
            onSelect={() => runAndClose(() => logoutMutation.mutate())}
            className="text-red-600 data-[selected=true]:bg-red-50 data-[selected=true]:text-red-600"
          >
            <LogOut className="mr-2 h-4 w-4" />
            Sign out
            <CommandShortcut>⇧⌘Q</CommandShortcut>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
