import { apiClient } from '@/modules/shared/api/client';
import type { PaginatedResponse } from '@/modules/shared/api/pagination';
import type { CapacityEvaluation, ReinsuranceRecord } from './types';

export type ReinsuranceListView =
  | 'treaties'
  | 'cessions'
  | 'settlements'
  | 'offers'
  | 'recoveries';

export interface ReinsuranceListParams {
  page: number;
  limit: number;
  search?: string;
  sortBy?: string;
  sortOrder?: 'ASC' | 'DESC';
  status?: string;
}

const LIST_PATHS: Record<ReinsuranceListView, string> = {
  treaties: '/tenant/reinsurance/treaties',
  cessions: '/tenant/reinsurance/cessions',
  settlements: '/tenant/reinsurance/settlements',
  offers: '/tenant/reinsurance/facultative-offers',
  recoveries: '/tenant/reinsurance/recoveries',
};

export const reinsuranceApi = {
  /** Server-side paged workbench list for one record type. */
  listPage: (
    view: ReinsuranceListView,
    params: ReinsuranceListParams,
    signal?: AbortSignal,
  ) =>
    apiClient
      .get<PaginatedResponse<ReinsuranceRecord>>(LIST_PATHS[view], {
        params,
        signal,
      })
      .then((r) => r.data),
  respondToTreatyInvitation: (
    treatyId: string,
    participantId: string,
    decision: 'ACCEPT' | 'DECLINE',
  ) =>
    apiClient
      .post(
        `/tenant/reinsurance/treaties/${treatyId}/participants/${participantId}/respond`,
        { decision },
      )
      .then((r) => r.data),
  respondToOffer: (id: string, quotedShare: number) =>
    apiClient
      .post(`/tenant/reinsurance/facultative-offers/${id}/respond`, {
        quoted_share_percent: quotedShare,
      })
      .then((r) => r.data),
  acceptOffer: (id: string, acceptedShare: number) =>
    apiClient
      .post(`/tenant/reinsurance/facultative-offers/${id}/accept`, {
        accepted_share_percent: acceptedShare,
      })
      .then((r) => r.data),
  admitRecovery: (id: string, amount: number) =>
    apiClient
      .post(`/tenant/reinsurance/recoveries/${id}/admit`, {
        admitted_amount: amount,
      })
      .then((r) => r.data),
  recordRecoveryReceipt: (
    id: string,
    amount: number,
    reference?: string,
    settlementNo?: string,
  ) =>
    apiClient
      .post(`/tenant/reinsurance/recoveries/${id}/receipts`, {
        amount,
        reference: reference || undefined,
        settlement_no: settlementNo?.trim() || undefined,
      })
      .then((r) => r.data),
  submitTreaty: (id: string) =>
    apiClient
      .post(`/tenant/reinsurance/treaties/${id}/submit`)
      .then((r) => r.data),
  approveTreaty: (id: string) =>
    apiClient
      .post(`/tenant/reinsurance/treaties/${id}/approve`)
      .then((r) => r.data),
  activateTreaty: (id: string) =>
    apiClient
      .post(`/tenant/reinsurance/treaties/${id}/activate`)
      .then((r) => r.data),
  submitCession: (id: string) =>
    apiClient
      .post(`/tenant/reinsurance/cessions/${id}/submit`)
      .then((r) => r.data),
  approveCession: (id: string) =>
    apiClient
      .post(`/tenant/reinsurance/cessions/${id}/approve`)
      .then((r) => r.data),
  applyCession: (id: string) =>
    apiClient
      .post(`/tenant/reinsurance/cessions/${id}/apply`)
      .then((r) => r.data),
  createDeclaration: (id: string) =>
    apiClient
      .post(`/tenant/reinsurance/cessions/${id}/declaration`)
      .then((r) => r.data),
  submitDeclarationToTiramis: (id: string) =>
    apiClient
      .post(`/tenant/reinsurance/declarations/${id}/tiramis`)
      .then((r) => r.data),
  settlementOptions: (signal?: AbortSignal) =>
    apiClient
      .get<{
        counterparties: { id: string; name: string }[];
        dimensions: {
          code: string;
          label: string;
          required: boolean;
          options?: { value: string; label: string }[];
        }[];
        activeBranch: string | null;
        methods: { method: string; direction: string; accountCode: string }[];
        currencies: string[];
        functionalCurrency: string;
      }>(LIST_PATHS.settlements + '/options', { signal })
      .then((r) => r.data),
  createSettlement: (input: {
    request_key: string;
    finance_dimensions: Record<string, string>;
    counterparty_company_id: string;
    settlement_type: string;
    cash_direction: 'IN' | 'OUT';
    currency: string;
    gross_amount: string;
    deduction_amount: string;
    payment_method: string;
  }) =>
    apiClient
      .post<ReinsuranceRecord>(LIST_PATHS.settlements, input)
      .then((r) => r.data),
  rejectSettlement: (id: string, reason: string) =>
    apiClient
      .post(LIST_PATHS.settlements + '/' + id + '/reject', { reason })
      .then((r) => r.data),
  submitSettlement: (id: string) =>
    apiClient
      .post(`/tenant/reinsurance/settlements/${id}/submit`)
      .then((r) => r.data),
  approveSettlement: (id: string) =>
    apiClient
      .post(`/tenant/reinsurance/settlements/${id}/approve`)
      .then((r) => r.data),
  paySettlement: (id: string, reference?: string, statementLine?: string) =>
    apiClient
      .post(`/tenant/reinsurance/settlements/${id}/pay`, {
        payment_reference: reference?.trim() || undefined,
        bank_statement_line_id: statementLine?.trim() || undefined,
      })
      .then((r) => r.data),
  evaluateCapacity: (data: Record<string, unknown>) =>
    apiClient
      .post<CapacityEvaluation>('/tenant/reinsurance/capacity/evaluate', data)
      .then((r) => r.data),
};
