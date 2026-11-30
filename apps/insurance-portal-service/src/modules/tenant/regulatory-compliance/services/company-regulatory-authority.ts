import { RegulatoryAuthorityType } from '@insurance-max/contracts';
import type { EntityManager } from 'typeorm';
import { RegulatoryAuthorityProfile } from '../entities/regulatory-authority-profile.entity';
import { CompanyRegulatoryProfile } from '../entities/company-regulatory-profile.entity';

export async function companyRegulatoryAuthority(
  m: EntityManager,
  company: string,
  configured?: CompanyRegulatoryProfile,
): Promise<RegulatoryAuthorityProfile> {
  if (!m.queryRunner?.isTransactionActive)
    return m.transaction((tx) =>
      companyRegulatoryAuthority(tx, company, configured),
    );
  await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    'regulatory/' + company,
  ]);
  const repo = m.getRepository(RegulatoryAuthorityProfile);
  const current = await repo.findOneBy({
    company_id: company,
    authority_code: 'TIRA',
  });
  if (current) return current;
  const profile =
    configured ??
    (await m
      .getRepository(CompanyRegulatoryProfile)
      .findOneBy({ company_id: company }));
  return repo.save(
    repo.create({
      company_id: company,
      authority_code: 'TIRA',
      authority_name: profile?.regulator_name ?? 'TIRA',
      jurisdiction_code: profile?.regulator_code ?? 'TZ',
      authority_type: RegulatoryAuthorityType.INSURANCE_REGULATOR,
      submission_channel: 'MANUAL',
      active: true,
      metadata: { seededBy: 'regulatory-calendar' },
    }),
  );
}
