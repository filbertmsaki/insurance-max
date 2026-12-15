import { AccessStatus } from '@insurance-max/portal-shared/enums/access-status.enum';

export interface CatalogAccessResolution {
  can_view: boolean;
  can_create_policy: boolean;
  resolved_via: 'user' | 'department' | 'branch' | 'default';
}

interface CatalogRule {
  access_status: AccessStatus;
  can_view: boolean;
  can_create_policy: boolean;
}

export function resolveCatalogRule(
  user?: CatalogRule,
  department?: CatalogRule,
  branch?: CatalogRule,
): CatalogAccessResolution {
  const rule = user ?? department ?? branch;
  const allowed = rule?.access_status === AccessStatus.ALLOW;
  return {
    can_view: allowed && rule.can_view,
    can_create_policy: allowed && rule.can_create_policy,
    resolved_via: user
      ? 'user'
      : department
        ? 'department'
        : branch
          ? 'branch'
          : 'default',
  };
}
