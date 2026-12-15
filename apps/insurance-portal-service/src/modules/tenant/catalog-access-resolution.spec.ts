import { AccessStatus } from '@insurance-max/portal-shared/enums/access-status.enum';
import { resolveCatalogRule } from './catalog-access-resolution';

const allow = {
  access_status: AccessStatus.ALLOW,
  can_view: true,
  can_create_policy: true,
};
const deny = { ...allow, access_status: AccessStatus.DENY };

describe('catalog access precedence', () => {
  it('enforces a user denial even when department and branch rules allow access', () => {
    expect(resolveCatalogRule(deny, allow, allow)).toEqual({
      can_view: false,
      can_create_policy: false,
      resolved_via: 'user',
    });
  });

  it('uses the department flags before the branch flags', () => {
    expect(
      resolveCatalogRule(
        undefined,
        { ...allow, can_create_policy: false },
        allow,
      ),
    ).toEqual({
      can_view: true,
      can_create_policy: false,
      resolved_via: 'department',
    });
    expect(resolveCatalogRule(undefined, deny, allow).can_view).toBe(false);
  });

  it('uses the branch rule when present and defaults to denying access', () => {
    expect(resolveCatalogRule(undefined, undefined, allow).can_view).toBe(true);
    expect(resolveCatalogRule()).toEqual({
      can_view: false,
      can_create_policy: false,
      resolved_via: 'default',
    });
  });
});
