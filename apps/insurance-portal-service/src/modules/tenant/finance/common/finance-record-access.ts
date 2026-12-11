import type { TenantDataScope } from '../../../shared/authorization/interfaces/tenant-data-scope.interface';
import { QuotationPolicyDataScope } from '../../../shared/authorization/quotation-policy-data-scope.enum';
import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm';

export type FinanceRecordAccess =
  | { kind: 'COMPANY' }
  | { kind: 'OWNER'; userId: string }
  | { kind: 'DIMENSION'; name: 'BRANCH' | 'DEPARTMENT'; ids: string[] };

export function financeRecordAccess(
  scope: TenantDataScope,
): FinanceRecordAccess {
  if (scope.ownRecordsOnly) return { kind: 'OWNER', userId: scope.userId };
  if (scope.quotationPolicyDataScope === QuotationPolicyDataScope.DEPARTMENT) {
    return {
      kind: 'DIMENSION',
      name: 'DEPARTMENT',
      ids: scope.allowedDepartmentIds ?? [],
    };
  }
  if (scope.canViewAllBranches) return { kind: 'COMPANY' };
  return { kind: 'DIMENSION', name: 'BRANCH', ids: scope.allowedBranchIds };
}

type FinanceDocument = {
  branch_id: string | null;
  finance_dimensions: Record<string, string> | null;
};

export function canAccessFinanceDocument(
  access: FinanceRecordAccess,
  owner: string | null,
  document?: FinanceDocument | null,
  requestedDimensions?: Record<string, string>,
) {
  if (access.kind === 'COMPANY') return true;
  if (access.kind === 'OWNER') return owner === access.userId;
  if (!document) return false;
  const booked = document.finance_dimensions?.[access.name];
  const dimension = (access.name === 'BRANCH' && document.branch_id) || booked;
  const requested = requestedDimensions?.[access.name];
  return (
    !!dimension &&
    access.ids.includes(dimension) &&
    (!booked || booked === dimension) &&
    (!requested || requested === dimension)
  );
}

export function restrictFinanceDocuments<T extends ObjectLiteral>(
  query: SelectQueryBuilder<T>,
  access: FinanceRecordAccess,
  record: 'invoice' | 'receipt' | 'payment',
) {
  if (access.kind === 'OWNER') {
    const owner = record === 'receipt' ? 'received_by' : 'created_by';
    query.andWhere(`${record}.${owner} = :financeOwner`, {
      financeOwner: access.userId,
    });
  } else if (access.kind === 'DIMENSION') {
    const document = record === 'payment' ? 'invoice' : record;
    const booked = `nullif(${document}.finance_dimensions->>:financeDimension,'')`;
    const effective =
      access.name === 'BRANCH'
        ? `coalesce(cast(${document}.branch_id AS text),${booked})`
        : booked;
    query.andWhere(
      `${document}.company_id=${record}.company_id AND ${effective}=ANY(CAST(:financeIds AS text[]))` +
        (access.name === 'BRANCH'
          ? ` AND (${booked} IS NULL OR ${booked}=${effective})`
          : ''),
      { financeDimension: access.name, financeIds: access.ids },
    );
  }
}
