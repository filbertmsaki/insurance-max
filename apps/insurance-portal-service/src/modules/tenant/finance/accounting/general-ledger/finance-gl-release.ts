import { hasBookReviewConflict } from '../../foundation/finance-setup/finance-book-review';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { FoundationActor } from './finance-ledger-foundation.service';
import {
  type ActivePostingBook,
  glDeployment,
  usesInsuranceMeasurement,
  ownedEvidence,
  bookChart,
} from './finance-book-request';
import { nativeComponents } from './finance-native-sources';
import type { Evidence } from './finance-gl-program';
import { financeConfigurationHash } from '../../foundation/finance-configuration/finance-configuration.types';
import {
  isStandardManualLedger,
  standardManualLedgerIsMarked,
  standardManualRoles,
} from '../../foundation/finance-setup/finance-standard-ledger';
import { candidateText } from '../journal-entries/finance-journal-candidate.types';

export const glComponents = [
  'MANUAL',
  'RECURRING',
  'ACCRUAL',
  'ACCRUAL_SETTLEMENT',
  'PREPAYMENT',
  'PREPAYMENT_RELEASE',
  'INTERBRANCH',
  'ALLOCATION',
  'REVALUATION',
] as const;
const glComponentNames: Record<(typeof glComponents)[number], string> = {
  MANUAL: 'manual journals',
  RECURRING: 'recurring journals',
  ACCRUAL: 'accruals',
  ACCRUAL_SETTLEMENT: 'accrual settlements',
  PREPAYMENT: 'prepayments',
  PREPAYMENT_RELEASE: 'prepayment releases',
  INTERBRANCH: 'interbranch journals',
  ALLOCATION: 'allocations',
  REVALUATION: 'currency revaluation',
};

export function standardManualSourceExclusions(cutoverDeclaration: string) {
  if (!candidateText(cutoverDeclaration, 800))
    throw new ConflictException(
      'Record how you will handle source transactions during the manual ledger cutover.',
    );
  return Object.fromEntries(
    nativeComponents.map(({ kind }) => [
      kind,
      'Manual ledger cutover. ' + cutoverDeclaration,
    ]),
  );
}

export async function glReadiness(m: EntityManager, b: ActivePostingBook) {
  const components = b.context.allowedComponents,
    blockers: string[] = [];
  let manualOnly = false;
  if (standardManualLedgerIsMarked(b.context)) {
    const [entity] = await m.query(
      'SELECT business_profile FROM finance_legal_entities WHERE tenant_id=$1 AND id=$2 FOR SHARE',
      [b.tenant_id, b.legal_entity_id],
    );
    if (
      !isStandardManualLedger(b.context) ||
      b.company_type !== 'INSURANCE_COMPANY' ||
      entity?.business_profile !== 'GENERAL_INSURER' ||
      b.book_role !== 'PRIMARY'
    ) {
      blockers.push('Review the standard TZS manual ledger scope.');
    } else {
      const reviewedRoles = standardManualRoles(await bookChart(m, b));
      const component = components[0];
      if (
        reviewedRoles.length !== component.debitRoles.length ||
        reviewedRoles.some(
          (role, index) => role !== component.debitRoles[index],
        )
      )
        blockers.push(
          'Review the manual journal roles against the current posting chart.',
        );
      else manualOnly = true;
    }
  }
  for (const kind of manualOnly ? (['MANUAL'] as const) : glComponents)
    if (
      !components.some(
        (c) =>
          c.origin === 'FIN02_GL' &&
          c.component === kind &&
          c.sourceEventType === null &&
          c.owner === 'FINANCE' &&
          ['ORDINARY', 'CASH'].includes(c.effect),
      )
    )
      blockers.push(
        'Review the general ledger posting rule for ' +
          glComponentNames[kind] +
          '.',
      );
  const missingNative = nativeComponents
    .filter(
      ({ event, kind, effect }) =>
        !components.some(
          (c) =>
            c.origin === 'INSURANCE_PORTAL_FINANCE' &&
            c.sourceEventType === event &&
            c.factKind === kind &&
            c.owner === 'FINANCE' &&
            c.effect === effect,
        ),
    )
    .map((c) => c.kind);
  if (usesInsuranceMeasurement(b)) {
    if (
      components.filter(
        (c) =>
          c.origin === 'INSURANCE_PORTAL_FINANCE' &&
          c.owner === 'FINANCE' &&
          c.effect === 'CASH' &&
          c.sourceEventType === 'PREMIUM_RECEIPT_POSTED' &&
          c.factKind === 'RECEIPT',
      ).length !== 1
    )
      blockers.push(
        'Approve the premium cash collection mapping for this book.',
      );
    if (
      components.filter(
        (c) =>
          c.origin === 'INSURANCE_PORTAL_FINANCE' &&
          c.factKind === 'INVOICE' &&
          c.sourceEventType === 'INVOICE_ISSUED' &&
          c.owner === 'FINANCE' &&
          c.effect === 'BILLING_MEMORANDUM',
      ).length !== 1
    )
      blockers.push(
        'Approve a premium billing memorandum rule for this IFRS book.',
      );
    if (
      !components.some(
        (c) =>
          c.origin === 'IFRS17_ENGINE' &&
          c.owner === 'IFRS17_ENGINE' &&
          c.effect === 'INSURANCE_MEASUREMENT' &&
          c.sourceEventType === 'IFRS17_MEASUREMENT_APPROVED' &&
          c.factKind === 'IFRS17_MEASUREMENT',
      )
    )
      blockers.push(
        'Approve the accounting policy and roles for insurance measurement movements.',
      );
  }
  const [dimensions] = await m.query(
    'SELECT payload FROM finance_configuration_releases WHERE id=$1 AND release_hash=$2',
    [b.controls.dimensionReleaseId, b.controls.dimensionReleaseHash],
  );
  if (!dimensions?.payload.companyMaster?.branchIds?.length)
    blockers.push(
      'Review at least one company branch in the dimension master.',
    );
  if (!b.controls.costCentres.length)
    blockers.push('Review an operating expense cost centre.');
  const [history] = await m.query(
    `SELECT count(*)::int AS overlaps FROM finance_operating_postings p JOIN finance_journal_entries old
    ON old.company_id=p.company_id AND old.source_type=p.source_type AND old.source_id=p.source_id WHERE p.book_id=$1`,
    [b.book_id],
  );
  if (history.overlaps)
    blockers.push(
      'Reconcile ' +
        history.overlaps +
        ' sources with both legacy and canonical accounting.',
    );
  const [stats] = await m.query(
    `SELECT count(*)::int candidates,count(j.id)::int posted,count(*) FILTER(WHERE j.id IS NULL)::int unposted FROM finance_operating_postings p LEFT JOIN finance_foundation_journals j ON j.candidate_id=p.candidate_id AND j.mode='LIVE' WHERE p.book_id=$1`,
    [b.book_id],
  );
  return {
    releaseId: b.release_id,
    manualOnly,
    blockers,
    missingNative,
    counts: stats,
    deployment: (await glDeployment(m, b)) ?? null,
  };
}
export async function recordGlDeployment(
  m: EntityManager,
  a: FoundationActor,
  b: ActivePostingBook,
  input: {
    action: 'ENABLE' | 'PAUSE';
    releaseId: string;
    evidence: Evidence | null;
    excludedSources?: Record<string, string>;
    previousSequence: string | null;
  },
  reason: string,
  standardBookReview?: { id: string; hash: string },
) {
  if (
    !input ||
    !['ENABLE', 'PAUSE'].includes(input.action) ||
    input.releaseId !== b.release_id
  )
    throw new ConflictException(
      'Refresh the active book release before this decision.',
    );
  if (standardBookReview) {
    if (input.action !== 'ENABLE' || !isStandardManualLedger(b.context))
      throw new ConflictException(
        'Use an approved standard book setup to enable manual posting.',
      );
  } else {
    if (!input.evidence)
      throw new ConflictException(
        'Select the supporting document for this rollout decision.',
      );
    await ownedEvidence(m, b, input.evidence);
  }
  const evidence = standardBookReview
    ? { setupReview: standardBookReview }
    : { document: input.evidence };
  const [release] = await m.query(
    'SELECT maker_subject_id,maker_natural_person_id FROM finance_foundation_documents WHERE id=$1',
    [b.release_id],
  );
  if (await hasBookReviewConflict(m, b.book_id, a, release))
    throw new ForbiddenException(
      'The release preparer cannot authorize rollout.',
    );
  const r = await glReadiness(m, b),
    ex = input.excludedSources ?? {};
  if (
    r.deployment?.action === input.action &&
    r.deployment.release_id === input.releaseId
  ) {
    const prior = r.deployment;
    if (
      prior.reviewer_subject_id !== a.subjectId ||
      prior.reviewer_person_id !== a.naturalPersonId ||
      prior.reason !== reason ||
      financeConfigurationHash({ ...evidence, exclusions: ex }) !==
        financeConfigurationHash({
          ...(standardBookReview
            ? { setupReview: prior.evidence.setupReview ?? null }
            : { document: prior.evidence.document ?? null }),
          exclusions: prior.evidence.exclusions,
        })
    )
      throw new ConflictException(
        'This rollout decision already has different signed evidence. Refresh the book history.',
      );
    return { sequence: prior.sequence, reused: true };
  }
  if ((r.deployment?.sequence ?? null) !== input.previousSequence)
    throw new ConflictException(
      'The deployment changed. Refresh its current decision.',
    );
  if (input.action === 'ENABLE') {
    if (r.blockers.length) throw new ConflictException(r.blockers.join(' '));
    if (
      Object.keys(ex).some((k) => !r.missingNative.includes(k)) ||
      r.missingNative.some(
        (k) =>
          typeof ex[k] !== 'string' || !ex[k].trim() || ex[k].length > 1000,
      )
    )
      throw new ConflictException(
        'Configure the remaining native sources or record an evidenced business exclusion for each unavailable source.',
      );
  }
  const [row] = await m.query(
    `INSERT INTO finance_gl_deployments(company_id,book_id,release_id,action,reviewer_subject_id,reviewer_person_id,evidence,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING sequence,action`,
    [
      b.company_id,
      b.book_id,
      b.release_id,
      input.action,
      a.subjectId,
      a.naturalPersonId,
      {
        ...evidence,
        exclusions: ex,
        readiness: {
          counts: r.counts,
          missingNative: r.missingNative,
          ...(r.manualOnly ? { manualOnly: true } : {}),
        },
      },
      reason,
    ],
  );
  return row;
}
