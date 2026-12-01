import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ValidationPipe,
} from '@nestjs/common';

import { CreateReinsuranceSettlementDto } from '../dto/reinsurance.dto';
import { ReinsuranceSettlementStatus } from '../enums/reinsurance.enums';
import { ReinsuranceSettlementService } from './reinsurance-settlement.service';

function makeSettlement(overrides: Record<string, unknown> = {}) {
  return {
    id: 'settlement-1',
    company_id: 'company-1',
    counterparty_company_id: 'counterparty-1',
    settlement_no: 'RIS-2026-00001',
    settlement_type: 'PREMIUM',
    currency: 'TZS',
    net_amount: '10000.00',
    paid_amount: '0.00',
    balance_amount: '10000.00',
    status: ReinsuranceSettlementStatus.SUBMITTED,
    submitted_by: 'maker-user',
    ...overrides,
  } as any;
}

function makeHarness(settlement: any) {
  const settlementRepository = {
    create: (value: any) => value,
    findOne: jest.fn().mockResolvedValue(settlement),
    save: jest.fn().mockImplementation(async (value: any) => value),
  };

  const scopeService = {
    assertRequestedBranchAllowed: jest.fn(),
    resolve: jest.fn().mockReturnValue({
      companyId: 'company-1',
      canViewAllBranches: true,
      allowedBranchIds: [],
      ownRecordsOnly: false,
    }),
  };

  const referenceService = {
    next: jest.fn().mockResolvedValue('RIS-2026-00002'),
  };

  const financeJournalService = {
    postReinsuranceSettlement: jest.fn().mockResolvedValue({ id: 'journal-1' }),
  };

  const current = { ...settlement };
  const readSettlement = jest.fn(
    async ({ where }: { where: Record<string, string> }) =>
      where.request_key && current.request_key !== where.request_key
        ? null
        : { ...current },
  );
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const manager = {
    query: jest.fn().mockResolvedValue([]),
    getRepository: () => ({
      create: (value: any) => value,
      findOne: readSettlement,
      findOneOrFail: async () => ({ ...current }),
      save: async (value: any) => Object.assign(current, value),
    }),
  };

  const dataSource = {
    transaction: jest.fn().mockImplementation(async (fn: any) => fn(manager)),
  };

  const service = new ReinsuranceSettlementService(
    dataSource as any,
    settlementRepository as any,
    scopeService as any,
    referenceService as any,
    financeJournalService as any,
    audit as any,
  );

  return {
    service,
    financeJournalService,
    manager,
    readSettlement,
    audit,
    scopeService,
  };
}

describe('ReinsuranceSettlementService', () => {
  const submitter = { id: 'maker-user', companyId: 'company-1' } as any;
  const approver = { id: 'checker-user', companyId: 'company-1' } as any;

  it('requires a company-wide grant to approve or pay a branchless historical settlement', async () => {
    const { service, scopeService, financeJournalService } =
      makeHarness(makeSettlement());
    scopeService.resolve.mockReturnValue({
      companyId: 'company-1',
      canViewAllBranches: false,
      allowedBranchIds: ['assigned-branch'],
      ownRecordsOnly: false,
    });
    await expect(
      service.approve(approver, 'settlement-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.confirmPayment(approver, 'settlement-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(
      financeJournalService.postReinsuranceSettlement,
    ).not.toHaveBeenCalled();
  });

  it.each(['IN', 'OUT'] as const)(
    'records a net settlement in its declared %s cash direction',
    async (cash_direction) => {
      const { service } = makeHarness(makeSettlement());
      const input = {
        counterparty_company_id: 'counterparty-1',
        settlement_type: 'NET_ACCOUNT',
        currency: 'TZS',
        gross_amount: '1000',
        deduction_amount: '100',
      };
      await expect(service.create(submitter, input)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(
        service.create(submitter, { ...input, cash_direction }),
      ).resolves.toMatchObject({ cash_direction, net_amount: '900.00' });
    },
  );

  it('preserves numeric and string amounts through the portal request validator', async () => {
    const pipe = new ValidationPipe({ transform: true, whitelist: true });
    const metadata = {
      type: 'body' as const,
      metatype: CreateReinsuranceSettlementDto,
    };
    const body = {
      counterparty_company_id: '7662eebb-185b-451f-87ec-e6fd5c42ab60',
      settlement_type: 'PREMIUM',
      currency: 'TZS',
      gross_amount: 75,
      deduction_amount: '0.25',
    };
    const { service } = makeHarness(makeSettlement());
    const values = await pipe.transform(body, metadata);
    expect(await service.create(submitter, values)).toMatchObject({
      gross_amount: '75.00',
      deduction_amount: '0.25',
      net_amount: '74.75',
    });
    for (const amount of [undefined, '75.123', '-1', 'not an amount']) {
      await expect(
        pipe.transform({ ...body, gross_amount: amount }, metadata),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('rejects zero cash movements and fully offset settlements', async () => {
    const { service } = makeHarness(makeSettlement());
    const input = {
      counterparty_company_id: 'counterparty-1',
      settlement_type: 'PREMIUM',
      currency: 'TZS',
    };
    for (const [gross_amount, deduction_amount] of [
      ['0', '0'],
      ['75', '75'],
    ]) {
      await expect(
        service.create(submitter, { ...input, gross_amount, deduction_amount }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('reuses the original settlement draft on retry and rejects a changed amount', async () => {
    const { service } = makeHarness(makeSettlement());
    const input = {
      request_key: '64d2998f-c0a0-4580-bf0b-a37d5212b60d',
      counterparty_company_id: 'counterparty-1',
      settlement_type: 'PREMIUM',
      currency: 'TZS',
      gross_amount: '100',
    };
    const first = await service.create(submitter, input);
    expect((await service.create(submitter, input)).settlement_no).toBe(
      first.settlement_no,
    );
    await expect(
      service.create(submitter, { ...input, gross_amount: '101' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  describe('approve', () => {
    it('rejects the submitter approving their own settlement', async () => {
      const { service } = makeHarness(makeSettlement());

      await expect(
        service.approve(submitter, 'settlement-1'),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('allows a different user to approve', async () => {
      const { service, manager, readSettlement, audit } =
        makeHarness(makeSettlement());

      const result = await service.approve(approver, 'settlement-1');

      expect(result.status).toBe(ReinsuranceSettlementStatus.APPROVED);
      expect(result.approved_by).toBe('checker-user');
      expect(readSettlement).toHaveBeenCalledWith({
        where: { id: 'settlement-1', company_id: 'company-1' },
        lock: { mode: 'pessimistic_write' },
      });
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'reinsurance.settlement.approve' }),
        manager,
      );
    });

    it('rejects approving a non-submitted settlement', async () => {
      const { service } = makeHarness(
        makeSettlement({ status: ReinsuranceSettlementStatus.DRAFT }),
      );

      await expect(
        service.approve(approver, 'settlement-1'),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('confirmPayment', () => {
    it('blocks cash confirmation for an existing zero-net draft approved before validation', async () => {
      const { service, financeJournalService } = makeHarness(
        makeSettlement({
          status: ReinsuranceSettlementStatus.APPROVED,
          net_amount: '0.00',
        }),
      );
      await expect(
        service.confirmPayment(approver, 'settlement-1', 'BANK-01'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(
        financeJournalService.postReinsuranceSettlement,
      ).not.toHaveBeenCalled();
    });

    it('rejects the submitter confirming their own settlement payment', async () => {
      const { service } = makeHarness(
        makeSettlement({ status: ReinsuranceSettlementStatus.APPROVED }),
      );

      await expect(
        service.confirmPayment(submitter, 'settlement-1'),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('posts exactly one finance journal entry and marks the settlement paid', async () => {
      const { service, financeJournalService } = makeHarness(
        makeSettlement({ status: ReinsuranceSettlementStatus.APPROVED }),
      );

      const result = await service.confirmPayment(approver, 'settlement-1');

      expect(
        financeJournalService.postReinsuranceSettlement,
      ).toHaveBeenCalledTimes(1);
      expect(result.status).toBe(ReinsuranceSettlementStatus.PAID);
      expect(result.settled_by).toBe('checker-user');
    });

    it('retains the bank reference and posts an assumed premium receipt once on retry', async () => {
      const { service, financeJournalService } = makeHarness(
        makeSettlement({
          status: ReinsuranceSettlementStatus.APPROVED,
          cash_direction: 'IN',
        }),
      );
      const first = await service.confirmPayment(
        approver,
        'settlement-1',
        'BANK-42',
      );
      expect(first.payment_reference).toBe('BANK-42');
      await expect(
        service.confirmPayment(approver, 'settlement-1', 'BANK-42'),
      ).resolves.toMatchObject({ finance_event_id: first.finance_event_id });
      await expect(
        service.confirmPayment(approver, 'settlement-1', 'BANK-43'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(
        financeJournalService.postReinsuranceSettlement,
      ).toHaveBeenCalledTimes(1);
      expect(
        financeJournalService.postReinsuranceSettlement.mock.calls[0][1],
      ).toMatchObject({ cashDirection: 'IN' });
    });

    it('rejects confirming payment on a non-approved settlement', async () => {
      const { service } = makeHarness(
        makeSettlement({ status: ReinsuranceSettlementStatus.SUBMITTED }),
      );

      await expect(
        service.confirmPayment(approver, 'settlement-1'),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });
});
