import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';

import { DataSource, EntityManager, IsNull, Repository } from 'typeorm';

import {
  DataRetentionAction,
  DataRetentionStatus,
} from '@insurance-max/contracts';

import { DataRetentionPolicy } from './entities/data-retention-policy.entity';
import { LegalHold } from './entities/legal-hold.entity';

@Injectable()
export class RetentionService {
  constructor(
    @InjectRepository(DataRetentionPolicy)
    private readonly policyRepository: Repository<DataRetentionPolicy>,
    @InjectRepository(LegalHold)
    private readonly legalHoldRepository: Repository<LegalHold>,
    private readonly configService: ConfigService,
    private readonly dataSource: DataSource,
  ) {}

  private async refreshEffectivePolicies(companyId?: string | null) {
    const [available] = await this.dataSource.query(
      "SELECT to_regprocedure('finance_refresh_retention(uuid)') IS NOT NULL ready",
    );
    if (available?.ready)
      await this.dataSource.query('SELECT finance_refresh_retention($1)', [
        companyId ?? null,
      ]);
  }
  async listPolicies(companyId?: string | null) {
    await this.refreshEffectivePolicies(companyId);
    return this.policyRepository.find({
      where: companyId
        ? [{ company_id: companyId }, { company_id: IsNull() }]
        : undefined,
      order: {
        resource_type: 'ASC',
        version_number: 'DESC',
        created_at: 'DESC',
      },
    });
  }

  listLegalHolds(companyId?: string | null) {
    return this.legalHoldRepository.find({
      where: companyId
        ? [{ company_id: companyId }, { company_id: IsNull() }]
        : undefined,
      order: { active: 'DESC', created_at: 'DESC' },
    });
  }

  async isUnderLegalHold(
    resourceType: string,
    resourceId: string,
    companyId?: string | null,
  ): Promise<boolean> {
    const hold = await this.legalHoldRepository.findOne({
      where: companyId
        ? [
            {
              resource_type: resourceType,
              resource_id: resourceId,
              active: true,
              company_id: companyId,
            },
            {
              resource_type: resourceType,
              resource_id: resourceId,
              active: true,
              company_id: IsNull(),
            },
          ]
        : {
            resource_type: resourceType,
            resource_id: resourceId,
            active: true,
            company_id: IsNull(),
          },
    });

    return Boolean(hold);
  }

  dryRun(companyId?: string | null) {
    return this.enforce(companyId, { dryRun: true });
  }

  async enforce(
    companyId?: string | null,
    options: { dryRun?: boolean; limit?: number } = {},
  ) {
    await this.refreshEffectivePolicies(companyId);
    const policies = await this.policyRepository.find({
      where: companyId
        ? [
            { company_id: companyId, status: DataRetentionStatus.ACTIVE },
            { company_id: IsNull(), status: DataRetentionStatus.ACTIVE },
          ]
        : { status: DataRetentionStatus.ACTIVE },
      order: { resource_type: 'ASC', version_number: 'DESC' },
    });
    const enabled =
      this.configService.get<boolean>('DATA_RETENTION_ENABLED') ?? true;
    const dryRun =
      options.dryRun ??
      this.configService.get<boolean>('DATA_RETENTION_DRY_RUN_DEFAULT') ??
      true;
    const limit =
      options.limit ??
      Number(
        this.configService.get<string>('DATA_RETENTION_ENFORCEMENT_LIMIT') ??
          500,
      );
    let itemsMatched = 0;
    let itemsBlockedByHold = 0;
    let itemsArchived = 0;
    let itemsAnonymized = 0;
    let itemsDeleted = 0;
    const actions: Awaited<ReturnType<typeof this.evaluatePolicy>>[] = [];

    for (const policy of policies) {
      const evaluation = await this.evaluatePolicy(policy, {
        companyId: companyId ?? policy.company_id,
        dryRun,
        enabled,
        limit,
      });

      itemsMatched += evaluation.itemsMatched;
      itemsBlockedByHold += evaluation.itemsBlockedByHold;
      itemsArchived += evaluation.itemsArchived;
      itemsAnonymized += evaluation.itemsAnonymized;
      itemsDeleted += evaluation.itemsDeleted;
      actions.push(evaluation);
    }

    return {
      enabled,
      dryRun,
      policiesEvaluated: policies.length,
      legalHoldsChecked: await this.legalHoldRepository.count({
        where: companyId
          ? [{ company_id: companyId }, { company_id: IsNull() }]
          : undefined,
      }),
      itemsMatched,
      itemsBlockedByHold,
      itemsArchived,
      itemsAnonymized,
      itemsDeleted,
      actions,
    };
  }

  private async evaluatePolicy(
    policy: DataRetentionPolicy,
    context: {
      companyId?: string | null;
      dryRun: boolean;
      enabled: boolean;
      limit: number;
    },
  ) {
    const table = this.parseResourceTable(policy.resource_type);
    const columns = await this.getTableColumns(table.schema, table.name);
    const cutoff = new Date(
      Date.now() - policy.retention_days * 24 * 60 * 60 * 1000,
    );
    const trigger = String(policy.rules?.triggerColumn ?? 'created_at');
    if (!columns.has(trigger) || !/^[a-z][a-z_]*$/.test(trigger))
      throw new BadRequestException(
        'Choose a supported retention trigger for this resource.',
      );
    const holdResources = [
      ...new Set([
        policy.resource_type,
        table.name,
        table.schema + '.' + table.name,
      ]),
    ];
    const holdCondition = [
      ...(columns.has('legal_hold') ? ['r.legal_hold IS TRUE'] : []),
      `EXISTS (SELECT 1 FROM legal_holds h WHERE h.active AND h.resource_type=ANY($3::text[])
        AND h.resource_id=r.id::text AND (h.company_id IS NULL OR h.company_id=${columns.has('company_id') ? 'r.company_id' : 'NULL::uuid'}))`,
    ].join(' OR ');
    const { ids: eligibleIds, blocked } = await this.findExpiredBatch({
      trigger,
      holdResources,
      holdCondition,
      archiveOnly: policy.action === DataRetentionAction.ARCHIVE,
      table,
      columns,
      cutoff,
      companyId: context.companyId ?? null,
      limit: context.limit,
    });
    let itemsBlockedByHold = blocked;
    let itemsArchived = 0;
    let itemsAnonymized = 0;
    let itemsDeleted = 0;

    if (!context.dryRun && context.enabled && eligibleIds.length) {
      const disposition = await this.dataSource.transaction(async (m) => {
        if (policy.rules?.approval) {
          const [active] = await m.query(
            `SELECT p.id FROM data_retention_policies p WHERE p.id=$1 AND p.status='ACTIVE' AND p.id=(
              SELECT v.id FROM data_retention_policies v WHERE v.company_id=p.company_id AND v.policy_code=p.policy_code AND v.status<>'SUSPENDED'
              AND v.finance_effective_from<=(now() AT TIME ZONE v.finance_timezone)::date
              ORDER BY v.finance_effective_from DESC,v.version_number DESC LIMIT 1) FOR SHARE OF p`,
            [policy.id],
          );
          if (!active)
            return { archived: 0, anonymized: 0, deleted: 0, held: 0 };
        }
        await m.query('LOCK TABLE legal_holds IN SHARE MODE');
        const locked: { id: string }[] = await m.query(
          'SELECT r.id FROM ' +
            this.quotedTable(table) +
            ' r WHERE r.id=ANY($1::uuid[]) AND r.' +
            this.quoteIdentifier(trigger) +
            '<$2 ' +
            (columns.has('deleted_at') ? 'AND r.deleted_at IS NULL ' : '') +
            (policy.action === DataRetentionAction.ARCHIVE &&
            columns.has('archived_at')
              ? 'AND r.archived_at IS NULL '
              : '') +
            (columns.has('retention_until')
              ? 'AND (r.retention_until IS NULL OR r.retention_until<=now()) '
              : '') +
            (columns.has('company_id')
              ? 'AND ($4::uuid IS NULL OR r.company_id=$4) '
              : '') +
            'AND NOT (' +
            holdCondition +
            ') ORDER BY r.id FOR UPDATE OF r',
          [
            eligibleIds,
            cutoff,
            holdResources,
            ...(columns.has('company_id') ? [context.companyId ?? null] : []),
          ],
        );
        const selected = locked.map((r) => r.id);
        const counts = {
          archived: 0,
          anonymized: 0,
          deleted: 0,
          held: eligibleIds.length - selected.length,
        };
        if (!selected.length) return counts;
        if (
          policy.action === DataRetentionAction.ARCHIVE ||
          policy.archive_before_delete
        ) {
          const dest = this.quotedTable(table),
            company = columns.has('company_id') ? 'r.company_id' : 'NULL::uuid',
            resource = table.schema + '.' + table.name;
          const related =
            resource === 'public.documents'
              ? "jsonb_build_object('versions',(SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.version_number),'[]'::jsonb) FROM document_versions v WHERE v.document_id=r.id AND v.company_id=r.company_id),'links',(SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.id),'[]'::jsonb) FROM document_links l WHERE l.document_id=r.id AND l.company_id=r.company_id))"
              : "'{}'::jsonb";
          await m.query(
            'INSERT INTO finance_retention_archives(company_id,resource,record_id,contents,related) SELECT ' +
              company +
              ',$2,r.id::text,to_jsonb(r),' +
              related +
              ' FROM ' +
              dest +
              ' r WHERE r.id=ANY($1::uuid[]) ON CONFLICT DO NOTHING',
            [selected, resource],
          );
          const verified = await m.query(
            'SELECT r.id FROM ' +
              dest +
              ' r WHERE r.id=ANY($1::uuid[]) AND EXISTS(SELECT 1 FROM finance_retention_archives a WHERE a.resource=$2 AND a.company_id IS NOT DISTINCT FROM ' +
              company +
              ' AND a.record_id=r.id::text AND a.contents=to_jsonb(r) AND a.related=' +
              related +
              ')',
            [selected, resource],
          );
          if (verified.length !== selected.length)
            throw new BadRequestException(
              'The complete archive could not be verified.',
            );
          counts.archived = verified.length;
          if (columns.has('archived_at'))
            await this.updateRows(
              m,
              table,
              selected,
              table.schema === 'public' &&
                table.name === 'documents' &&
                columns.has('status')
                ? "archived_at=now(),status='ARCHIVED'"
                : 'archived_at = NOW()',
            );
        }
        if (policy.action === DataRetentionAction.ANONYMIZE)
          counts.anonymized = await this.anonymizeRows(
            m,
            table,
            columns,
            selected,
          );
        if (policy.action === DataRetentionAction.DELETE)
          counts.deleted = await this.deleteRows(m, table, columns, selected);
        return counts;
      });
      itemsArchived = disposition.archived;
      itemsAnonymized = disposition.anonymized;
      itemsDeleted = disposition.deleted;
      itemsBlockedByHold += disposition.held;
    }

    return {
      policyCode: policy.policy_code,
      resourceType: policy.resource_type,
      action: policy.action,
      retentionDays: policy.retention_days,
      archiveBeforeDelete: policy.archive_before_delete,
      cutoff: cutoff.toISOString(),
      itemsMatched: blocked + eligibleIds.length,
      itemsBlockedByHold,
      itemsEligible: eligibleIds.length,
      itemsArchived,
      itemsAnonymized,
      itemsDeleted,
    };
  }

  private parseResourceTable(resourceType: string) {
    if (
      !/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$/.test(resourceType)
    ) {
      throw new BadRequestException(
        `Retention resource type is not a valid table identifier: ${resourceType}`,
      );
    }

    const [schema, name] = resourceType.includes('.')
      ? resourceType.split('.')
      : ['public', resourceType];

    return { schema, name };
  }

  private async getTableColumns(schema: string, table: string) {
    const rows = await this.dataSource.query<Array<{ column_name: string }>>(
      `
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = $2
      `,
      [schema, table],
    );
    const columns = new Set(rows.map((row) => row.column_name));

    if (!columns.has('id')) {
      throw new BadRequestException(
        `Retention resource ${schema}.${table} must expose an id column`,
      );
    }

    return columns;
  }

  private async findExpiredBatch(params: {
    table: { schema: string; name: string };
    columns: Set<string>;
    trigger: string;
    archiveOnly: boolean;
    holdResources: string[];
    holdCondition: string;
    cutoff: Date;
    companyId: string | null;
    limit: number;
  }) {
    if (params.companyId && !params.columns.has('company_id'))
      return { ids: [] as string[], blocked: 0 };
    const where = [this.quoteIdentifier(params.trigger) + ' < $1'];
    const values: unknown[] = [
      params.cutoff,
      params.limit,
      params.holdResources,
    ];

    if (params.companyId && params.columns.has('company_id')) {
      values.push(params.companyId);
      where.push(`company_id = $${values.length}`);
    }

    if (params.columns.has('deleted_at')) {
      where.push('deleted_at IS NULL');
    }

    if (params.columns.has('retention_until'))
      where.push('(r.retention_until IS NULL OR r.retention_until<=now())');
    if (params.archiveOnly) {
      if (params.columns.has('archived_at'))
        where.push('r.archived_at IS NULL');
      else {
        values.push(params.table.schema + '.' + params.table.name);
        where.push(
          'NOT EXISTS(SELECT 1 FROM finance_retention_archives a WHERE a.resource=$' +
            values.length +
            ' AND a.record_id=r.id::text AND a.company_id IS NOT DISTINCT FROM ' +
            (params.columns.has('company_id') ? 'r.company_id' : 'NULL::uuid') +
            ' AND a.contents=to_jsonb(r))',
        );
      }
    }
    // A held record counts in the audit totals without consuming a place in the eligible batch.
    const [batch] = await this.dataSource.query<
      Array<{ ids: string[]; blocked: number }>
    >(
      `WITH candidates AS (
        SELECT r.id,r.${this.quoteIdentifier(params.trigger)} AS due,(${params.holdCondition}) AS held
        FROM ${this.quotedTable(params.table)} r WHERE ${where.join(' AND ')}
      )
      SELECT ARRAY(SELECT id FROM candidates WHERE NOT held ORDER BY due,id LIMIT $2) AS ids,
        (SELECT count(*)::int FROM candidates WHERE held) AS blocked`,
      values,
    );
    return batch;
  }

  private anonymizeRows(
    m: EntityManager,
    table: { schema: string; name: string },
    columns: Set<string>,
    ids: string[],
  ) {
    const assignments = [
      'email',
      'phone',
      'mobile',
      'name',
      'first_name',
      'last_name',
      'address',
    ]
      .filter((column) => columns.has(column))
      .map((column) => `${this.quoteIdentifier(column)} = NULL`);

    if (!assignments.length) {
      return 0;
    }

    return this.updateRows(m, table, ids, assignments.join(', '));
  }

  private deleteRows(
    m: EntityManager,
    table: { schema: string; name: string },
    columns: Set<string>,
    ids: string[],
  ) {
    if (columns.has('deleted_at')) {
      return this.updateRows(
        m,
        table,
        ids,
        table.schema === 'public' &&
          table.name === 'documents' &&
          columns.has('status')
          ? "deleted_at=now(),status='DELETED'"
          : 'deleted_at = NOW()',
      );
    }

    return m
      .query(
        `DELETE FROM ${this.quotedTable(table)} WHERE id = ANY($1::uuid[])`,
        [ids],
      )
      .then((result) => result?.[1] ?? ids.length);
  }

  private async updateRows(
    m: EntityManager,
    table: { schema: string; name: string },
    ids: string[],
    assignment: string,
  ) {
    const result = await m.query(
      `
        UPDATE ${this.quotedTable(table)}
        SET ${assignment}
        WHERE id = ANY($1::uuid[])
      `,
      [ids],
    );

    return result?.[1] ?? ids.length;
  }

  private quotedTable(table: { schema: string; name: string }) {
    return `${this.quoteIdentifier(table.schema)}.${this.quoteIdentifier(table.name)}`;
  }

  private quoteIdentifier(identifier: string) {
    return `"${identifier.replace(/"/g, '""')}"`;
  }
}
