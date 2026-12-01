import { financeTestCalendar } from '../support/finance-test-calendar';
import {
  ForbiddenException,
  INestApplication,
  UnauthorizedException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { FinanceConfigurationReviews1796100000000 } from '../../src/database/migrations/1796100000000-FinanceConfigurationReviews';
import { FinanceChartSourceAuthorities1796200000000 } from '../../src/database/migrations/1796200000000-FinanceChartSourceAuthorities';
import { FinanceJournalCandidates1796300000000 } from '../../src/database/migrations/1796300000000-FinanceJournalCandidates';
import { FinanceApprovalGovernance1796400000000 } from '../../src/database/migrations/1796400000000-FinanceApprovalGovernance';
import { FinanceEventContractPreviews1796500000000 } from '../../src/database/migrations/1796500000000-FinanceEventContractPreviews';
import { FinanceIntegrationReliability1796600000000 } from '../../src/database/migrations/1796600000000-FinanceIntegrationReliability';
import { FinanceOwnedExceptions1796700000000 } from '../../src/database/migrations/1796700000000-FinanceOwnedExceptions';
import { FinancePolicyGovernance1797100000000 } from '../../src/database/migrations/1797100000000-FinancePolicyGovernance';
import { FinanceLedgerFoundation1797200000000 } from '../../src/database/migrations/1797200000000-FinanceLedgerFoundation';
import { FinanceRecurringAllocationPreviews1797800000000 } from '../../src/database/migrations/1797800000000-FinanceRecurringAllocationPreviews';
import { FinanceAllocationPreviewReviews1797900000000 } from '../../src/database/migrations/1797900000000-FinanceAllocationPreviewReviews';
import { FinanceSourceAttestationRegistry1798300000000 } from '../../src/database/migrations/1798300000000-FinanceSourceAttestationRegistry';
import { FinanceSourceKeyChangeRegistry1798400000000 } from '../../src/database/migrations/1798400000000-FinanceSourceKeyChangeRegistry';
import { FinanceSourceKeyChangesController } from '../../src/modules/tenant/finance/integrations/source-evidence/finance-source-key-changes.controller';
import { FinanceSourceKeyChangesService } from '../../src/modules/tenant/finance/integrations/source-evidence/finance-source-key-changes.service';
import { FinanceIndependentAccessController } from '../../src/modules/tenant/finance/accounting/general-ledger/independent-access/finance-independent-access.controller';
import { FinanceIndependentAccessService } from '../../src/modules/tenant/finance/accounting/general-ledger/independent-access/finance-independent-access.service';
import { FinancePortalIdentityService } from '../../src/modules/tenant/finance/foundation/finance-setup/finance-portal-identity.service';
import { FinanceApprovalService } from '../../src/modules/tenant/finance/governance/finance-approvals/finance-approval.service';
import { FinancePermissions } from '../../src/modules/tenant/finance/governance/finance-permissions/finance.permissions';
import { FinanceAllocationSchedulerService } from '../../src/modules/tenant/finance/accounting/allocations/finance-allocation-scheduler.service';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { FinanceSourceAttestationsService } from '../../src/modules/tenant/finance/integrations/source-evidence/finance-source-attestations.service';
import { FINANCE_JOURNAL_DIMENSION_VERIFIER } from '../../src/modules/tenant/finance/foundation/accounting-dimensions/finance-reviewed-dimension-master';
import { FinanceJournalCandidateService } from '../../src/modules/tenant/finance/accounting/journal-entries/finance-journal-candidate.service';
import { FinanceLedgerFoundationService } from '../../src/modules/tenant/finance/accounting/general-ledger/finance-ledger-foundation.service';
import { sourceByteHash } from '../../src/modules/tenant/finance/accounting/accounting-events/finance-event.types';
import { financeConfigurationHash } from '../../src/modules/tenant/finance/foundation/finance-configuration/finance-configuration.types';
import { FinanceConfigurationService } from '../../src/modules/tenant/finance/foundation/finance-configuration/finance-configuration.service';
import { FinanceLegalEntity } from '../../src/modules/tenant/finance/foundation/entities/finance-legal-entity.entity';
import { FinanceAccountingBook } from '../../src/modules/tenant/finance/foundation/entities/finance-accounting-book.entity';
import { FinanceScopeMembership } from '../../src/modules/tenant/finance/foundation/entities/finance-scope-membership.entity';
import { FinanceLegalEntitySourceMap } from '../../src/modules/tenant/finance/foundation/entities/finance-legal-entity-source-map.entity';
import { FinanceConfigurationAuthority } from '../../src/modules/tenant/finance/foundation/entities/finance-configuration-authority.entity';
import { FinanceConfigurationRelease } from '../../src/modules/tenant/finance/foundation/entities/finance-configuration-release.entity';
import { FinanceConfigurationEvent } from '../../src/modules/tenant/finance/foundation/entities/finance-configuration-event.entity';
import { withFinanceTestDatabase } from '../support/finance-test-database';
import { createCandidateFixture } from '../support/finance-candidate-fixture';

const CONSOLIDATED_MIGRATIONS = [
  FinanceConfigurationReviews1796100000000,
  FinanceChartSourceAuthorities1796200000000,
  FinanceJournalCandidates1796300000000,
  FinanceApprovalGovernance1796400000000,
  FinanceEventContractPreviews1796500000000,
  FinanceIntegrationReliability1796600000000,
  FinanceOwnedExceptions1796700000000,
  FinancePolicyGovernance1797100000000,
  FinanceLedgerFoundation1797200000000,
  FinanceRecurringAllocationPreviews1797800000000,
  FinanceAllocationPreviewReviews1797900000000,
  FinanceSourceAttestationRegistry1798300000000,
  FinanceSourceKeyChangeRegistry1798400000000,
];

/** Identity resolution is swapped per scenario; the real service needs a portal user/company graph. */
const identity: {
  resolve: (
    user: { token?: string } | undefined,
    scope: { legalEntityId: string; bookId: string },
    permission: string,
  ) => Promise<unknown>;
} = {
  resolve: async () => {
    throw new UnauthorizedException('No synthetic session.');
  },
};

async function createConsolidatedApp(
  serviceDb: DataSource,
): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      TypeOrmModule.forRootAsync({
        useFactory: () => ({ ...serviceDb.options, migrations: [] }),
        dataSourceFactory: async () => serviceDb,
      }),
    ],
    controllers: [
      FinanceSourceKeyChangesController,
      FinanceIndependentAccessController,
    ],
    providers: [
      FinanceSourceAttestationsService,
      FinanceSourceKeyChangesService,
      FinanceIndependentAccessService,
      FinanceApprovalService,
      FinanceLedgerFoundationService,
      FinanceJournalCandidateService,
      {
        // The scenario below exercises signed-attestation dimension evidence.
        provide: FINANCE_JOURNAL_DIMENSION_VERIFIER,
        useFactory: (service: FinanceSourceAttestationsService) =>
          service.verifyDimensions.bind(service),
        inject: [FinanceSourceAttestationsService],
      },
      {
        provide: FinancePortalIdentityService,
        useValue: {
          identityFor: (user: any, scope: any, permission: string) =>
            identity.resolve(user, scope, permission),
        },
      },
    ],
  }).compile();
  const app = moduleRef.createNestApplication({ rawBody: true, logger: false });
  // Stands in for the portal JWT guard: the bearer token becomes request.user.
  app.use((req: any, _res: unknown, next: () => void) => {
    const header = req.headers.authorization;
    req.user =
      typeof header === 'string' && header.startsWith('Bearer ')
        ? { token: header.slice(7) }
        : undefined;
    next();
  });
  await app.init();
  return app;
}

describe('consolidated independent Finance access and source evidence', () => {
  it('serves source evidence and independent ledger access from the portal on one database', async () => {
    await withFinanceTestDatabase(
      async ({ dataSource: fixture }) => {
        const database = String(fixture.options.database);
        const user = encodeURIComponent(process.env.FINANCE_TEST_PG_USER!);
        const password = encodeURIComponent(
          process.env.FINANCE_TEST_PG_PASSWORD!,
        );
        const url = `postgres://${user}:${password}@127.0.0.1:${process.env.FINANCE_TEST_PG_PORT}/${database}`;
        const serviceDb = new DataSource({
          type: 'postgres',
          url,
          synchronize: false,
          migrationsRun: false,
          migrations: CONSOLIDATED_MIGRATIONS,
          entities: [
            FinanceLegalEntity,
            FinanceAccountingBook,
            FinanceScopeMembership,
            FinanceLegalEntitySourceMap,
            FinanceConfigurationAuthority,
            FinanceConfigurationRelease,
            FinanceConfigurationEvent,
          ],
        });
        const previousWorker = process.env.FINANCE_ALLOCATION_WORKER_ID;
        const previousAdminKey =
          process.env.FINANCE_SOURCE_KEY_ADMIN_PUBLIC_KEY;
        const previousAdminFingerprint =
          process.env.FINANCE_SOURCE_KEY_ADMIN_FINGERPRINT;
        try {
          process.env.FINANCE_ALLOCATION_WORKER_ID = randomUUID();
          await serviceDb.initialize();
          const calendar = await financeTestCalendar(serviceDb);
          const firstRun = calendar.start.slice(0, 8) + '17';
          const secondRun = calendar.today.slice(0, 8) + '17';
          const migrations = await serviceDb.runMigrations({
            transaction: 'all',
          });
          expect(migrations.map((m) => m.name)).toEqual([
            'FinanceConfigurationReviews1796100000000',
            'FinanceChartSourceAuthorities1796200000000',
            'FinanceJournalCandidates1796300000000',
            'FinanceApprovalGovernance1796400000000',
            'FinanceEventContractPreviews1796500000000',
            'FinanceIntegrationReliability1796600000000',
            'FinanceOwnedExceptions1796700000000',
            'FinancePolicyGovernance1797100000000',
            'FinanceLedgerFoundation1797200000000',
            'FinanceRecurringAllocationPreviews1797800000000',
            'FinanceAllocationPreviewReviews1797900000000',
            'FinanceSourceAttestationRegistry1798300000000',
            'FinanceSourceKeyChangeRegistry1798400000000',
          ]);
          const [tables] = await serviceDb.query(
            `SELECT to_regclass('finance_allocation_worker_authorities') IS NOT NULL AS authorities, to_regclass('finance_allocation_preview_occurrences') IS NOT NULL AS occurrences, to_regclass('finance_allocation_preview_reviews') IS NOT NULL AS reviews, to_regclass('finance_foundation_journals') IS NOT NULL AS ledger`,
          );
          expect(tables).toEqual({
            authorities: true,
            occurrences: true,
            reviews: true,
            ledger: true,
          });
          const app = await createConsolidatedApp(serviceDb);
          try {
            await request(app.getHttpServer())
              .post('/internal/company-source-attestations')
              .send({})
              .expect(404);
            const tenant = randomUUID(),
              company = randomUUID(),
              keyId = randomUUID(),
              keys = generateKeyPairSync('ed25519'),
              administrator = generateKeyPairSync('ed25519');
            process.env.FINANCE_SOURCE_KEY_ADMIN_PUBLIC_KEY =
              administrator.publicKey
                .export({ type: 'spki', format: 'pem' })
                .toString();
            process.env.FINANCE_SOURCE_KEY_ADMIN_FINGERPRINT = sourceByteHash(
              administrator.publicKey.export({ type: 'spki', format: 'der' }),
            );
            const keyChange = {
              schema: 'FINANCE_SOURCE_KEY_CHANGE_V1',
              changeId: randomUUID(),
              action: 'GRANT',
              tenantId: tenant,
              companyId: company,
              keyId,
              producerId: 'SYNTHETIC',
              sourcePublicKeyPem: keys.publicKey
                .export({ type: 'spki', format: 'pem' })
                .toString(),
              validFrom: new Date(Date.now() - 300000).toISOString(),
              validTo: new Date(Date.now() + 3600000).toISOString(),
              issuedAt: new Date(Date.now() - 60000).toISOString(),
              expiresAt: new Date(Date.now() + 300000).toISOString(),
            };
            const signChange = (value: unknown) => {
              const body = Buffer.from(JSON.stringify(value));
              return {
                body,
                signature: sign(null, body, administrator.privateKey).toString(
                  'base64',
                ),
              };
            };
            const granted = signChange(keyChange);
            const rogue = generateKeyPairSync('ed25519');
            await request(app.getHttpServer())
              .post('/internal/finance/source-key-changes')
              .set('content-type', 'application/json')
              .set(
                'x-finance-key-admin-signature',
                sign(null, granted.body, rogue.privateKey).toString('base64'),
              )
              .send(granted.body.toString())
              .expect(403);
            await expect(
              serviceDb.query(
                `INSERT INTO finance_source_attestation_keys(id,tenant_id,source_company_id,producer_id,public_key_pem,key_fingerprint,state,valid_from,valid_to) VALUES($1,$2,$3,'SYNTHETIC',$4,$5,'ENABLED',$6,$7)`,
                [
                  randomUUID(),
                  tenant,
                  company,
                  keyChange.sourcePublicKeyPem,
                  sourceByteHash(
                    keys.publicKey.export({ type: 'spki', format: 'der' }),
                  ),
                  keyChange.validFrom,
                  keyChange.validTo,
                ],
              ),
            ).rejects.toThrow('signed audit evidence');
            await request(app.getHttpServer())
              .post('/internal/finance/source-key-changes')
              .set('content-type', 'application/json')
              .send(granted.body.toString())
              .expect(403);
            expect(
              (
                await request(app.getHttpServer())
                  .post('/internal/finance/source-key-changes')
                  .set('content-type', 'application/json')
                  .set('x-finance-key-admin-signature', granted.signature)
                  .send(granted.body.toString())
                  .expect(200)
              ).body,
            ).toMatchObject({
              action: 'GRANT',
              reused: false,
              postingAuthorized: false,
            });
            expect(
              (
                await request(app.getHttpServer())
                  .post('/internal/finance/source-key-changes')
                  .set('content-type', 'application/json')
                  .set('x-finance-key-admin-signature', granted.signature)
                  .send(granted.body.toString())
                  .expect(200)
              ).body,
            ).toMatchObject({ reused: true });
            const payload = {
              schema: 'FINANCE_COMPANY_SOURCE_ATTESTATION_V1',
              tenantId: tenant,
              companyId: company,
              keyId,
              producerId: 'SYNTHETIC',
              revision: 1,
              issuedAt: new Date(Date.now() - 60000).toISOString(),
              expiresAt: new Date(Date.now() + 1800000).toISOString(),
              branches: [
                { id: randomUUID(), code: 'HQ', status: 'active' },
                { id: randomUUID(), code: 'EAST', status: 'active' },
              ].sort((a, b) => (a.id < b.id ? -1 : 1)),
              products: [
                {
                  id: randomUUID(),
                  productCode: 'MOTOR',
                  active: true,
                  lifecycleStatus: 'ACTIVE',
                  versionId: randomUUID(),
                  versionStatus: 'PUBLISHED',
                  effectiveFrom: calendar.start,
                  effectiveTo: calendar.end,
                  definitionHash: 'a'.repeat(64),
                },
              ],
            };
            const pack = (value: unknown) => {
              const body = Buffer.from(JSON.stringify(value));
              return {
                body,
                signature: sign(null, body, keys.privateKey).toString('base64'),
              };
            };
            const sourceAttestations = app.get(
                FinanceSourceAttestationsService,
              ),
              signed = pack(payload);
            await expect(
              sourceAttestations.ingest(signed.body, undefined as any),
            ).rejects.toThrow(ForbiddenException);
            expect(
              await sourceAttestations.ingest(signed.body, signed.signature),
            ).toMatchObject({ reused: false, postingAuthorized: false });
            expect(
              await sourceAttestations.ingest(signed.body, signed.signature),
            ).toMatchObject({ reused: true });
            const conflict = pack({
              ...payload,
              branches: [{ ...payload.branches[0], code: 'OTHER' }],
            });
            await expect(
              sourceAttestations.ingest(conflict.body, conflict.signature),
            ).rejects.toThrow('different signed bytes');
            const foreign = pack({
              ...payload,
              companyId: randomUUID(),
              revision: 2,
            });
            await expect(
              sourceAttestations.ingest(foreign.body, foreign.signature),
            ).rejects.toThrow('company-scoped');
            const skipped = pack({ ...payload, revision: 3 });
            await expect(
              sourceAttestations.ingest(skipped.body, skipped.signature),
            ).rejects.toThrow('consecutive');
            const tampered = pack({ ...payload, revision: 2 });
            await expect(
              sourceAttestations.ingest(tampered.body, signed.signature),
            ).rejects.toThrow('signature');
            const expired = pack({
              ...payload,
              revision: 2,
              issuedAt: new Date(Date.now() - 120000).toISOString(),
              expiresAt: new Date(Date.now() - 60000).toISOString(),
            });
            await expect(
              sourceAttestations.ingest(expired.body, expired.signature),
            ).rejects.toThrow('expired');
            await expect(
              sourceAttestations.ingest(tampered.body, signed.signature),
            ).rejects.toThrow(ForbiddenException);
            const entity = await serviceDb
              .getRepository(FinanceLegalEntity)
              .save({
                tenant_id: tenant,
                entity_code: 'TEST',
                legal_name: 'Synthetic source entity',
                business_profile: 'GENERAL_INSURER',
              });
            const book = await serviceDb
              .getRepository(FinanceAccountingBook)
              .save({
                tenant_id: tenant,
                legal_entity_id: entity.id,
                book_code: 'TEST',
              });
            const scope = { legalEntityId: entity.id, bookId: book.id };
            const human = () => ({
              kind: 'USER' as const,
              tenantId: tenant,
              subjectId: randomUUID(),
              naturalPersonId: randomUUID(),
            });
            const maker = human(),
              checker = human();
            for (const [actor, permission] of [
              [maker, 'PREPARE_CONFIG'],
              [checker, 'REVIEW_CONFIG'],
            ] as const)
              await serviceDb
                .getRepository(FinanceConfigurationAuthority)
                .save({
                  tenant_id: tenant,
                  legal_entity_id: entity.id,
                  book_id: book.id,
                  subject_id: actor.subjectId,
                  natural_person_id: actor.naturalPersonId,
                  permission,
                  state: 'ENABLED',
                  authority_reference: 'SYNTHETIC-ONLY',
                  valid_from: new Date('2020-01-01T00:00:00.000Z'),
                });
            const map = await serviceDb
              .getRepository(FinanceLegalEntitySourceMap)
              .save({
                tenant_id: tenant,
                legal_entity_id: entity.id,
                source_system: 'INSURANCE_PORTAL_FINANCE',
                source_company_id: company,
                legal_role: 'INSURER',
                business_profile: 'GENERAL_INSURER',
                mapping_version: 1,
                valid_from: calendar.start,
                valid_to: calendar.end,
                state: 'DRAFT',
              });
            const config = new FinanceConfigurationService(serviceDb);
            const reviewed = async (input: any) => {
              const draft = await config.createDraft(
                maker,
                scope,
                {
                  version: 1,
                  effectiveFrom: calendar.start,
                  effectiveTo: calendar.end,
                  dependencyRefs: [],
                  ...input,
                },
                'synthetic draft',
              );
              await config.submit(
                maker,
                scope,
                draft.id,
                draft.release_hash,
                'synthetic submit',
              );
              return config.reviewInactive(
                checker,
                scope,
                draft.id,
                draft.release_hash,
                'REVIEWED_INACTIVE',
                'synthetic review',
              );
            };
            const association = await reviewed({
              kind: 'SOURCE_ASSOCIATIONS',
              key: 'SOURCE',
              sourceMapIds: [map.id],
            });
            const snapshot = {
              companyId: company,
              effectiveFrom: calendar.start,
              effectiveTo: calendar.end,
              branches: payload.branches,
              products: payload.products.map((product) => ({
                id: product.id,
                product_code: product.productCode,
                is_active: product.active,
                lifecycle_status: product.lifecycleStatus,
                current_version_id: product.versionId,
                version_status: product.versionStatus,
                effective_from: product.effectiveFrom,
                effective_to: product.effectiveTo,
                definition_hash: product.definitionHash,
              })),
            };
            const master = await reviewed({
              kind: 'DIMENSIONS',
              key: 'MASTER',
              payload: {
                companyMaster: {
                  schema: 'FINANCE_COMPANY_DIMENSION_MASTER_V1',
                  branchIds: payload.branches.map((branch) => branch.id),
                  productIds: payload.products.map((product) => product.id),
                  snapshot,
                  snapshotHash: financeConfigurationHash(snapshot),
                },
              },
            });
            const selection = {
              economicOrigin: 'SCHEDULED_ALLOCATION',
              accountingDate: firstRun,
              lines: [
                {
                  lineKey: 'TEST',
                  roleCode: 'TEST',
                  debit: '0',
                  credit: '0',
                  dimensions: {
                    COMPANY: company,
                    DIMENSION_RELEASE: master.id,
                    DIMENSION_HASH: master.release_hash,
                    SOURCE_ASSOCIATION: association.id,
                    SOURCE_ASSOCIATION_HASH: association.release_hash,
                    BRANCH: payload.branches[0].id,
                    PRODUCT: payload.products[0].id,
                  },
                },
              ],
            };
            await expect(
              serviceDb.transaction((m) =>
                sourceAttestations.verifyDimensions(
                  m,
                  [tenant, entity.id, book.id],
                  selection,
                ),
              ),
            ).resolves.toBeUndefined();
            const journalVerifier = app.get(FINANCE_JOURNAL_DIMENSION_VERIFIER);
            expect(
              Reflect.get(
                app.get(FinanceJournalCandidateService),
                'dimensionVerifier',
              ),
            ).toBe(journalVerifier);
            expect(
              Reflect.get(
                app.get(FinanceLedgerFoundationService),
                'dimensionVerifier',
              ),
            ).toBe(journalVerifier);
            await expect(
              serviceDb.transaction((m) =>
                journalVerifier(m, [tenant, entity.id, book.id], selection),
              ),
            ).resolves.toBeUndefined();
            const rule = await reviewed({
              kind: 'DIMENSIONS',
              key: 'RULE',
              payload: {
                schema: 'FINANCE_ALLOCATION_RULE_V1',
                activationAuthorized: false,
                frequency: 'MONTHLY',
                dayOfMonth: 15,
                sourceBranch: payload.branches[0].id.toUpperCase(),
                expenseRole: 'EXPENSE',
                interbranchRole: 'CLEARING',
                targets: [
                  {
                    branch: payload.branches[1].id.toUpperCase(),
                    weight: 1000000,
                  },
                ],
              },
            });
            const schedule = await reviewed({
              kind: 'DIMENSIONS',
              key: 'SCHEDULE',
              effectiveFrom: calendar.start,
              payload: {
                schema: 'FINANCE_ALLOCATION_SCHEDULE_V2',
                activationAuthorized: false,
                ruleId: rule.id,
                ruleHash: rule.release_hash,
                amountMinor: '101',
                currency: 'USD',
                decimalScale: 2,
                dimension: {
                  companyId: company,
                  dimensionReleaseId: master.id,
                  dimensionReleaseHash: master.release_hash,
                  sourceAssociationId: association.id,
                  sourceAssociationHash: association.release_hash,
                },
              },
            });
            const worker = randomUUID();
            await serviceDb.query(
              `INSERT INTO finance_allocation_worker_authorities(tenant_id,legal_entity_id,book_id,worker_subject_id,schedule_release_id,schedule_release_hash,state,authority_reference,valid_from) VALUES($1,$2,$3,$4,$5,$6,'ENABLED','SYNTHETIC-WORKER','2020-01-01')`,
              [
                tenant,
                entity.id,
                book.id,
                worker,
                schedule.id,
                schedule.release_hash,
              ],
            );
            const isolatedWorker = new FinanceAllocationSchedulerService(
              serviceDb,
              true,
              sourceAttestations.verifyDimensions.bind(sourceAttestations),
            );
            expect(
              (await isolatedWorker.runDue(worker, firstRun))[0].state,
            ).toBe('CREATED');
            expect(
              (
                await serviceDb.query(
                  'SELECT count(*)::integer AS count FROM finance_allocation_preview_occurrences',
                )
              )[0].count,
            ).toBe(1);
            const portalIdentity = {
              schema: 'FINANCE_PORTAL_IDENTITY_V1',
              tenantId: tenant,
              companyId: company,
              sourceUserId: randomUUID(),
              subjectId: checker.subjectId,
              naturalPersonId: checker.naturalPersonId,
              legalEntityId: entity.id,
              bookId: book.id,
              postingAuthorized: false,
            };
            const membership = await serviceDb
              .getRepository(FinanceScopeMembership)
              .save({
                tenant_id: tenant,
                legal_entity_id: entity.id,
                book_id: book.id,
                subject_id: checker.subjectId,
                subject_kind: 'USER',
                state: 'ENABLED',
                permission: 'READ_DRAFT',
                authority_reference: 'SYNTHETIC-INDEPENDENT-READ',
                valid_from: new Date('2020-01-01T00:00:00.000Z'),
              });
            const candidateFixture = await createCandidateFixture(serviceDb, {
              calendar,
              base: { tenantId: tenant, entity, books: [book], maker, checker },
            });
            await serviceDb.query(
              `INSERT INTO finance_journal_candidate_authorities(tenant_id,legal_entity_id,book_id,subject_id,natural_person_id,permission,state,authority_reference,valid_from) VALUES($1,$2,$3,$4,$5,'PREPARE_CANDIDATE','ENABLED','SYNTHETIC','2020-01-01')`,
              [
                tenant,
                entity.id,
                book.id,
                checker.subjectId,
                checker.naturalPersonId,
              ],
            );
            const [binding] = await serviceDb.query(
              `INSERT INTO finance_foundation_identity_bindings(source_company_id,source_user_id,tenant_id,legal_entity_id,book_id,subject_id,natural_person_id,authority_reference,valid_from) VALUES($1,$2,$3,$4,$5,$6,$7,'SYNTHETIC','2020-01-01') RETURNING id`,
              [
                company,
                portalIdentity.sourceUserId,
                tenant,
                entity.id,
                book.id,
                checker.subjectId,
                checker.naturalPersonId,
              ],
            );
            await serviceDb.query(
              `INSERT INTO finance_foundation_authorities(tenant_id,legal_entity_id,book_id,subject_id,natural_person_id,capability,company_role,authority_reference,limits,valid_from) VALUES($1,$2,$3,$4,$5,'READ','FINANCE_OPERATOR','SYNTHETIC','{}','2020-01-01')`,
              [
                tenant,
                entity.id,
                book.id,
                checker.subjectId,
                checker.naturalPersonId,
              ],
            );
            let sessionRevoked = false,
              prepareDenied = false,
              prepareCalls = 0,
              rejectPrepareRecheck = false,
              wrongCompany = false;
            identity.resolve = async (user, scope, permission) => {
              const prepare =
                permission === FinancePermissions.FOUNDATION_PREPARE;
              if (prepare) prepareCalls++;
              if (
                user?.token !== 'synthetic-session' ||
                sessionRevoked ||
                (prepareDenied && prepare) ||
                (rejectPrepareRecheck && prepare && prepareCalls === 2)
              )
                throw new UnauthorizedException(
                  'Portal session or Finance access is no longer valid.',
                );
              void scope;
              return {
                ...portalIdentity,
                companyId: wrongCompany ? randomUUID() : company,
              };
            };
            try {
              const query = {
                legalEntityId: entity.id,
                bookId: book.id,
                associationId: association.id,
                associationHash: association.release_hash,
              };
              await request(app.getHttpServer())
                .get('/tenant/finance/independent/session')
                .query(query)
                .expect(401);
              await request(app.getHttpServer())
                .get('/tenant/finance/independent/session')
                .query(query)
                .set('authorization', 'Bearer invalid')
                .expect(401);
              expect(
                (
                  await request(app.getHttpServer())
                    .get('/tenant/finance/independent/session')
                    .query(query)
                    .set('authorization', 'Bearer synthetic-session')
                    .expect(200)
                ).body,
              ).toMatchObject({
                permission: 'READ_DRAFT',
                postingAuthorized: false,
              });
              expect(
                (
                  await request(app.getHttpServer())
                    .get('/tenant/finance/independent/allocation-previews')
                    .query(query)
                    .set('authorization', 'Bearer synthetic-session')
                    .expect(200)
                ).body.previews,
              ).toHaveLength(1);
              const journalQuery = {
                ...query,
                mode: 'VALIDATION',
                from: calendar.start,
                to: calendar.end,
              };
              const candidateInput = candidateFixture.input();
              candidateInput.accountingDate = (
                await serviceDb.query(
                  'SELECT statement_timestamp()::date::text AS today',
                )
              )[0].today;
              const candidateBody = {
                scope: query,
                input: candidateInput,
                reason: 'synthetic inactive preparation',
              };
              prepareDenied = true;
              await request(app.getHttpServer())
                .post('/tenant/finance/independent/journal-candidates')
                .set('authorization', 'Bearer synthetic-session')
                .send(candidateBody)
                .expect(401);
              prepareDenied = false;
              const prepared = await request(app.getHttpServer())
                .post('/tenant/finance/independent/journal-candidates')
                .set('authorization', 'Bearer synthetic-session')
                .send(candidateBody)
                .expect(201);
              expect(prepared.body).toMatchObject({
                state: 'PREPARED_INACTIVE',
                postingAuthorized: false,
                maker_subject_id: checker.subjectId,
              });
              await request(app.getHttpServer())
                .post(
                  `/tenant/finance/independent/journal-candidates/${prepared.body.id}/validation`,
                )
                .set('authorization', 'Bearer synthetic-session')
                .send({
                  scope: query,
                  subjectHash: prepared.body.subject_hash,
                  reason: 'self review must fail',
                })
                .expect(403);
              prepareCalls = 0;
              rejectPrepareRecheck = true;
              await request(app.getHttpServer())
                .post('/tenant/finance/independent/journal-candidates')
                .set('authorization', 'Bearer synthetic-session')
                .send({
                  ...candidateBody,
                  input: {
                    ...candidateInput,
                    economicSourceId: 'RECHECK-MUST-ROLL-BACK',
                  },
                })
                .expect(401);
              rejectPrepareRecheck = false;
              expect(
                (
                  await serviceDb.query(
                    'SELECT count(*)::integer AS n FROM finance_journal_candidates',
                  )
                )[0].n,
              ).toBe(1);
              expect(
                (
                  await request(app.getHttpServer())
                    .get('/tenant/finance/independent/journals')
                    .query(journalQuery)
                    .set('authorization', 'Bearer synthetic-session')
                    .expect(200)
                ).body.journals,
              ).toEqual([]);
              expect(
                (
                  await request(app.getHttpServer())
                    .get('/tenant/finance/independent/journals/export')
                    .query(journalQuery)
                    .set('authorization', 'Bearer synthetic-session')
                    .expect(200)
                ).body,
              ).toMatchObject({
                schema: 'FINANCE_JOURNAL_EXPORT_V1',
                journals: [],
                mode: 'VALIDATION',
              });
              await serviceDb.query(
                'UPDATE finance_foundation_identity_bindings SET revoked_at=statement_timestamp() WHERE id=$1',
                [binding.id],
              );
              await request(app.getHttpServer())
                .get('/tenant/finance/independent/journals')
                .query(journalQuery)
                .set('authorization', 'Bearer synthetic-session')
                .expect(403);
              await request(app.getHttpServer())
                .get('/tenant/finance/independent/journals/export')
                .query(journalQuery)
                .set('authorization', 'Bearer synthetic-session')
                .expect(403);
              await request(app.getHttpServer())
                .get('/tenant/finance/independent/session')
                .query({ ...query, bookId: randomUUID() })
                .set('authorization', 'Bearer synthetic-session')
                .expect(403);
              wrongCompany = true;
              await request(app.getHttpServer())
                .get('/tenant/finance/independent/session')
                .query(query)
                .set('authorization', 'Bearer synthetic-session')
                .expect(403);
              wrongCompany = false;
              sessionRevoked = true;
              await request(app.getHttpServer())
                .get('/tenant/finance/independent/session')
                .query(query)
                .set('authorization', 'Bearer synthetic-session')
                .expect(401);
              sessionRevoked = false;
              await serviceDb.query(
                "UPDATE finance_scope_memberships SET valid_to=statement_timestamp()-interval '1 second' WHERE id=$1",
                [membership.id],
              );
              await request(app.getHttpServer())
                .get('/tenant/finance/independent/session')
                .query(query)
                .set('authorization', 'Bearer synthetic-session')
                .expect(403);
              await serviceDb.query(
                'UPDATE finance_scope_memberships SET valid_to=NULL WHERE id=$1',
                [membership.id],
              );
              await serviceDb.query(
                "UPDATE finance_scope_memberships SET state='REVOKED',revoked_at=statement_timestamp() WHERE id=$1",
                [membership.id],
              );
              await request(app.getHttpServer())
                .get('/tenant/finance/independent/session')
                .query(query)
                .set('authorization', 'Bearer synthetic-session')
                .expect(403);
            } finally {
              identity.resolve = async () => {
                throw new UnauthorizedException('No synthetic session.');
              };
            }
            const changed = pack({
              ...payload,
              revision: 2,
              branches: [
                { ...payload.branches[0], code: 'CHANGED' },
                payload.branches[1],
              ],
            });
            await sourceAttestations.ingest(changed.body, changed.signature);
            await expect(
              serviceDb.transaction((m) =>
                sourceAttestations.verifyDimensions(
                  m,
                  [tenant, entity.id, book.id],
                  selection,
                ),
              ),
            ).rejects.toThrow('differ from the reviewed dimension snapshot');
            expect(
              (await isolatedWorker.runDue(worker, secondRun))[0].state,
            ).toBe('HELD');
            const archived = pack({
              ...payload,
              revision: 3,
              issuedAt: new Date(Date.now() - 120000).toISOString(),
              expiresAt: new Date(Date.now() - 60000).toISOString(),
            });
            await sourceAttestations.ingest(
              archived.body,
              archived.signature,
              true,
            );
            await expect(
              serviceDb.transaction((m) =>
                sourceAttestations.verifyDimensions(
                  m,
                  [tenant, entity.id, book.id],
                  selection,
                ),
              ),
            ).rejects.toThrow('current company-scoped source attestation');
            await expect(
              serviceDb.transaction((m) =>
                journalVerifier(m, [tenant, entity.id, book.id], selection),
              ),
            ).rejects.toThrow('current company-scoped source attestation');
            const wrongCompanyRevoke = signChange({
              ...keyChange,
              changeId: randomUUID(),
              action: 'REVOKE',
              companyId: randomUUID(),
            });
            await request(app.getHttpServer())
              .post('/internal/finance/source-key-changes')
              .set('content-type', 'application/json')
              .set(
                'x-finance-key-admin-signature',
                wrongCompanyRevoke.signature,
              )
              .send(wrongCompanyRevoke.body.toString())
              .expect(403);
            const revoked = signChange({
              ...keyChange,
              changeId: randomUUID(),
              action: 'REVOKE',
            });
            expect(
              (
                await request(app.getHttpServer())
                  .post('/internal/finance/source-key-changes')
                  .set('content-type', 'application/json')
                  .set('x-finance-key-admin-signature', revoked.signature)
                  .send(revoked.body.toString())
                  .expect(200)
              ).body,
            ).toMatchObject({ action: 'REVOKE', postingAuthorized: false });
            await expect(
              serviceDb.query('DELETE FROM finance_source_key_changes'),
            ).rejects.toThrow('append only');
            await expect(
              serviceDb.transaction((m) =>
                sourceAttestations.verifyDimensions(
                  m,
                  [tenant, entity.id, book.id],
                  selection,
                ),
              ),
            ).rejects.toThrow('current company-scoped source attestation');
            await expect(
              serviceDb.query('DELETE FROM finance_source_attestations'),
            ).rejects.toThrow('append only');
            expect(
              (
                await serviceDb.query(
                  'SELECT count(*)::integer AS count FROM finance_allocation_worker_authorities',
                )
              )[0].count,
            ).toBe(1);
          } finally {
            await app.close();
          }
        } finally {
          if (previousWorker === undefined)
            delete process.env.FINANCE_ALLOCATION_WORKER_ID;
          else process.env.FINANCE_ALLOCATION_WORKER_ID = previousWorker;
          if (previousAdminKey === undefined)
            delete process.env.FINANCE_SOURCE_KEY_ADMIN_PUBLIC_KEY;
          else
            process.env.FINANCE_SOURCE_KEY_ADMIN_PUBLIC_KEY = previousAdminKey;
          if (previousAdminFingerprint === undefined)
            delete process.env.FINANCE_SOURCE_KEY_ADMIN_FINGERPRINT;
          else
            process.env.FINANCE_SOURCE_KEY_ADMIN_FINGERPRINT =
              previousAdminFingerprint;
          if (serviceDb.isInitialized) await serviceDb.destroy();
        }
      },
      process.env,
      'scope-foundations',
    );
  }, 120000);
});
