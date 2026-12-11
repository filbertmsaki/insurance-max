import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  ObjectLiteral,
  Repository,
  SelectQueryBuilder,
} from 'typeorm';
import {
  paginateQueryBuilder,
  type ListQueryOptions,
} from '@insurance-max/portal-shared/utils/paginate-query.util';
import { IdentifierGeneratorService } from '../../../../shared/identifiers/identifier-generator.service';
import { Company } from '../../../../platform/companies/entities/company.entity';
import { Customer } from '../../../customers/entities/customer.entity';
import { Policy } from '../../../policies/entities/policy.entity';
import { Quotation } from '../../../quotations/entities/quotation.entity';
import { CreateInvoiceDto } from '../invoices/dto/create-invoice.dto';
import type { FinanceListQuery } from './dto/find-finance-records-query.dto';
import { CommissionPayment } from '../../payables/commission-payables/entities/commission-payment.entity';
import { CommissionTransaction } from '../../payables/commission-payables/entities/commission-transaction.entity';
import { FinanceRefund } from '../refunds/entities/finance-refund.entity';
import { FinanceJournalEntry } from '../../accounting/journal-entries/entities/finance-journal-entry.entity';
import { Invoice } from '../invoices/entities/invoice.entity';
import { InvoiceItem } from '../invoices/entities/invoice-item.entity';
import { PaymentTransaction } from '../payment-transactions/entities/payment-transaction.entity';
import { Receipt } from '../receipts/entities/receipt.entity';
import { InvoiceLifecycleStatus } from '../../common/enums/finance-status.enums';

type NumericLike = number | string | null | undefined;

import { DecimalUtil } from '../../../../shared/finance/decimal.util';
import { withPostingStatus } from '../../accounting/general-ledger/finance-document-posting-status';
import {
  canReadHistoricalJournal,
  restrictHistoricalJournals,
} from '../../accounting/journal-entries/historical-journal-access';
import type { TenantDataScope } from '../../../../shared/authorization/interfaces/tenant-data-scope.interface';
import {
  canAccessFinanceDocument,
  financeRecordAccess,
  restrictFinanceDocuments,
  type FinanceRecordAccess,
} from '../../common/finance-record-access';

@Injectable()
export class BillingCommissionService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly identifiers: IdentifierGeneratorService,
    @InjectRepository(Invoice)
    private readonly invoiceRepository: Repository<Invoice>,
    @InjectRepository(Receipt)
    private readonly receiptRepository: Repository<Receipt>,
    @InjectRepository(PaymentTransaction)
    private readonly paymentTransactionRepository: Repository<PaymentTransaction>,
    @InjectRepository(CommissionTransaction)
    private readonly commissionTransactionRepository: Repository<CommissionTransaction>,
    @InjectRepository(CommissionPayment)
    private readonly commissionPaymentRepository: Repository<CommissionPayment>,
    @InjectRepository(FinanceRefund)
    private readonly financeRefundRepository: Repository<FinanceRefund>,
    @InjectRepository(FinanceJournalEntry)
    private readonly financeJournalEntryRepository: Repository<FinanceJournalEntry>,
    @InjectRepository(Company)
    private readonly companyRepository: Repository<Company>,
    @InjectRepository(Customer)
    private readonly customerRepository: Repository<Customer>,
    @InjectRepository(Quotation)
    private readonly quotationRepository: Repository<Quotation>,
    @InjectRepository(Policy)
    private readonly policyRepository: Repository<Policy>,
  ) {}

  private normalizeText(value?: string | null): string | null {
    if (value === undefined || value === null) return null;
    const normalized = String(value).trim();
    return normalized.length ? normalized : null;
  }

  private normalizeMoney(value: NumericLike): string {
    return DecimalUtil.exactMoney(value);
  }

  private normalizeDateOnly(value?: string | null): string | null {
    if (!value) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('Invalid date value');
    }
    return date.toISOString().slice(0, 10);
  }

  private async ensureExists<T extends ObjectLiteral>(
    repository: Repository<T>,
    where: Record<string, unknown>,
    message: string,
  ): Promise<T> {
    const entity = await repository.findOne({ where: where as any });
    if (!entity) {
      throw new BadRequestException(message);
    }
    return entity;
  }

  /** Status filter applied before paging so records and count share it. */
  private applyStatusFilter<T extends ObjectLiteral>(
    qb: SelectQueryBuilder<T>,
    alias: string,
    query: FinanceListQuery,
  ) {
    const status = query.status?.trim();
    if (status) {
      qb.andWhere(`UPPER(${alias}.status) = :status`, {
        status: status.toUpperCase(),
      });
    }
  }

  /**
   * Company scope must already be on qb. Returns the table contract
   * (pagination) plus the legacy meta block for older consumers.
   */
  private async paginateFinanceList<T extends ObjectLiteral>(
    qb: SelectQueryBuilder<T>,
    query: FinanceListQuery,
    options: ListQueryOptions,
  ) {
    const result = await paginateQueryBuilder(qb, query, options);
    const { page, limit, total, totalPages, hasNextPage, hasPreviousPage } =
      result.pagination;
    return {
      ...result,
      meta: {
        totalItems: total,
        itemCount: result.data.length,
        itemsPerPage: limit,
        totalPages,
        currentPage: page,
        hasNextPage,
        hasPreviousPage,
      },
    };
  }

  private async ensureInvoice(companyId: string, id: string): Promise<Invoice> {
    const invoice = await this.invoiceRepository.findOne({
      where: { id, company_id: companyId },
      relations: {
        company: true,
        insurer_company: true,
        intermediary_company: true,
        customer: true,
        quotation: true,
        policy: true,
        creator: true,
        updater: true,
        items: true,
      },
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    return invoice;
  }

  private async ensureReceipt(companyId: string, id: string): Promise<Receipt> {
    const receipt = await this.receiptRepository.findOne({
      where: { id, company_id: companyId },
      relations: {
        company: true,
        customer: true,
        invoice: true,
        receiver: true,
      },
    });
    if (!receipt) throw new NotFoundException('Receipt not found');
    return receipt;
  }

  private async ensurePaymentTransaction(
    companyId: string,
    id: string,
  ): Promise<PaymentTransaction> {
    const payment = await this.paymentTransactionRepository.findOne({
      where: { id, company_id: companyId },
      relations: { company: true, invoice: true, receipt: true },
    });
    if (!payment) throw new NotFoundException('Payment transaction not found');
    return payment;
  }

  private async ensureCommissionTransaction(
    companyId: string,
    id: string,
  ): Promise<CommissionTransaction> {
    const commission = await this.commissionTransactionRepository.findOne({
      where: { id, company_id: companyId },
      relations: {
        company: true,
        insurer_company: true,
        intermediary_company: true,
        invoice: true,
        receipt: true,
        commission_rule: true,
      },
    });
    if (!commission)
      throw new NotFoundException('Commission transaction not found');
    return commission;
  }

  private async ensureCommissionPayment(
    companyId: string,
    id: string,
  ): Promise<CommissionPayment> {
    const payment = await this.commissionPaymentRepository.findOne({
      where: { id, company_id: companyId },
      relations: {
        company: true,
        intermediary_company: true,
        approver: true,
        payer: true,
        items: true,
      },
    });
    if (!payment) throw new NotFoundException('Commission payment not found');
    return payment;
  }

  private async ensureRefund(
    companyId: string,
    id: string,
  ): Promise<FinanceRefund> {
    const refund = await this.financeRefundRepository.findOne({
      where: { id, company_id: companyId },
    });

    if (!refund) {
      throw new NotFoundException('Refund not found');
    }

    return refund;
  }

  async findFinanceJournal(
    scope: TenantDataScope,
    id: string,
  ): Promise<FinanceJournalEntry> {
    const access = financeRecordAccess(scope);
    const journal = await this.financeJournalEntryRepository.findOne({
      where: { id, company_id: scope.companyId },
      relations: { lines: true },
    });

    if (journal) {
      if (canReadHistoricalJournal(journal, access)) return journal;
      throw new NotFoundException('Finance journal not found');
    }
    const [schema] = await this.dataSource.query(
      "SELECT to_regclass('public.finance_historical_journal_archive') IS NOT NULL AS present",
    );
    if (schema.present) {
      const [archived] = await this.dataSource.query(
        'SELECT journal FROM finance_historical_journal_archive WHERE company_id=$1 AND original_id=$2',
        [scope.companyId, id],
      );
      if (archived && canReadHistoricalJournal(archived.journal, access))
        return archived.journal;
    }
    throw new NotFoundException('Finance journal not found');
  }

  private async syncInvoiceItems(
    manager: any,
    invoiceId: string,
    items: Array<{
      item_type: string;
      item_name: string;
      description?: string | null;
      quantity?: number | string | null;
      unit_amount?: number | string | null;
      total_amount?: number | string | null;
    }>,
  ): Promise<void> {
    const itemRepo = manager.getRepository(InvoiceItem);
    await itemRepo.delete({ invoice_id: invoiceId });
    if (!items.length) return;
    await itemRepo.save(
      items.map((item) =>
        itemRepo.create({
          invoice_id: invoiceId,
          item_type: item.item_type,
          item_name: item.item_name,
          description: item.description ?? null,
          quantity: this.normalizeMoney(item.quantity),
          unit_amount: this.normalizeMoney(item.unit_amount),
          total_amount: this.normalizeMoney(item.total_amount),
        }),
      ),
    );
  }

  private async resolveInvoiceCustomerId(
    companyId: string,
    dto: CreateInvoiceDto,
  ): Promise<string> {
    await this.ensureExists(
      this.companyRepository,
      { id: companyId },
      'Company not found',
    );
    await this.ensureExists(
      this.companyRepository,
      { id: dto.insurer_company_id },
      'Insurer company not found',
    );

    if (dto.intermediary_company_id) {
      await this.ensureExists(
        this.companyRepository,
        { id: dto.intermediary_company_id },
        'Intermediary company not found',
      );
    }

    const directCustomerId = this.normalizeText(dto.customer_id);
    if (directCustomerId) {
      const directCustomer = await this.customerRepository.findOne({
        where: { id: directCustomerId, company_id: companyId },
      });

      if (directCustomer) {
        return directCustomer.id;
      }
    }

    if (dto.quotation_id) {
      const quotation = await this.quotationRepository.findOne({
        where: { id: dto.quotation_id, company_id: companyId },
        select: {
          id: true,
          customer_id: true,
        },
      });

      if (quotation?.customer_id) {
        const quotationCustomer = await this.customerRepository.findOne({
          where: { id: quotation.customer_id, company_id: companyId },
        });

        if (quotationCustomer) {
          return quotationCustomer.id;
        }
      }
    }

    throw new BadRequestException('Customer not found for company');
  }

  private async validateInvoiceScope(
    companyId: string,
    dto: CreateInvoiceDto,
  ): Promise<string> {
    const customerId = await this.resolveInvoiceCustomerId(companyId, dto);

    if (dto.quotation_id) {
      await this.ensureExists(
        this.quotationRepository,
        { id: dto.quotation_id, company_id: companyId },
        'Quotation not found for company',
      );
    }
    if (dto.policy_id) {
      await this.ensureExists(
        this.policyRepository,
        { id: dto.policy_id, company_id: companyId },
        'Policy not found for company',
      );
    }

    return customerId;
  }

  async createInvoice(
    companyId: string,
    dto: CreateInvoiceDto,
    userId: string,
  ): Promise<Invoice> {
    const customerId = await this.validateInvoiceScope(companyId, dto);
    return this.dataSource
      .transaction(async (manager) => {
        const invoiceRepo = manager.getRepository(Invoice);
        const invoiceNo = await this.identifiers.generateInvoiceNumber(
          companyId,
          manager,
        );
        const items = dto.items ?? [];
        const itemTotal = DecimalUtil.exactMoney(
          items.reduce(
            (sum, item) => sum.plus(DecimalUtil.value(item.total_amount)),
            DecimalUtil.value(0),
          ),
        );
        const totalAmount = dto.total_amount ?? itemTotal;
        const invoice = invoiceRepo.create({
          company_id: companyId,
          insurer_company_id: dto.insurer_company_id,
          intermediary_company_id: dto.intermediary_company_id ?? null,
          customer_id: customerId,
          quotation_id: dto.quotation_id ?? null,
          policy_id: dto.policy_id ?? null,
          endorsement_id: dto.endorsement_id ?? null,
          cancellation_id: dto.cancellation_id ?? null,
          renewal_id: dto.renewal_id ?? null,
          invoice_no: invoiceNo,
          invoice_type: dto.invoice_type,
          currency: dto.currency?.trim().toUpperCase() ?? 'TZS',
          gross_amount: this.normalizeMoney(dto.gross_amount ?? itemTotal),
          discount_amount: this.normalizeMoney(dto.discount_amount),
          tax_amount: this.normalizeMoney(dto.tax_amount),
          charges_amount: this.normalizeMoney(dto.charges_amount),
          total_amount: this.normalizeMoney(totalAmount),
          paid_amount: '0.00',
          balance_amount: this.normalizeMoney(totalAmount),
          status: InvoiceLifecycleStatus.DRAFT,
          due_date: this.normalizeDateOnly(dto.due_date),
          payment_term_code: dto.payment_term_code ?? null,
          created_by: userId,
          updated_by: userId,
        });
        const saved = await invoiceRepo.save(invoice);
        await this.syncInvoiceItems(manager, saved.id, items);
        return manager.getRepository(Invoice).findOneOrFail({
          where: { id: saved.id, company_id: companyId },
          relations: {
            company: true,
            insurer_company: true,
            intermediary_company: true,
            customer: true,
            quotation: true,
            policy: true,
            creator: true,
            updater: true,
            items: true,
          },
        });
      })
      .catch((error) => {
        if (error instanceof ConflictException) {
          throw error;
        }
        throw error;
      });
  }

  async findInvoices(
    companyId: string,
    query: FinanceListQuery,
    access: FinanceRecordAccess,
  ) {
    const qb = this.invoiceRepository
      .createQueryBuilder('invoice')
      .leftJoinAndSelect('invoice.customer', 'customer')
      .leftJoinAndSelect('invoice.policy', 'policy')
      .leftJoinAndSelect('invoice.quotation', 'quotation')
      .where('invoice.company_id = :companyId', { companyId });
    restrictFinanceDocuments(qb, access, 'invoice');
    if (query.quotation_id) {
      qb.andWhere('invoice.quotation_id = :quotationId', {
        quotationId: query.quotation_id,
      });
    }
    if (query.policy_id) {
      qb.andWhere('invoice.policy_id = :policyId', {
        policyId: query.policy_id,
      });
    }
    this.applyStatusFilter(qb, 'invoice', query);
    return this.paginateFinanceList(qb, query, {
      sortable: {
        invoice_no: 'invoice.invoice_no',
        status: 'invoice.status',
        due_date: 'invoice.due_date',
        total_amount: 'invoice.total_amount',
        paid_amount: 'invoice.paid_amount',
        balance_amount: 'invoice.balance_amount',
        created_at: 'invoice.created_at',
        updated_at: 'invoice.updated_at',
      },
      defaultSort: 'created_at',
      searchable: [
        'invoice.invoice_no',
        'invoice.status',
        'customer.first_name',
        'customer.last_name',
        'customer.company_name',
        'quotation.quotation_no',
      ],
      tieBreaker: 'invoice.id',
    });
  }

  async findInvoice(
    companyId: string,
    id: string,
    access: FinanceRecordAccess,
  ): Promise<Invoice> {
    const invoice = await this.ensureInvoice(companyId, id);
    if (!canAccessFinanceDocument(access, invoice.created_by, invoice))
      throw new NotFoundException('Invoice not found');
    return withPostingStatus(this.dataSource.manager, 'INVOICE', invoice);
  }

  async findReceipts(
    companyId: string,
    query: FinanceListQuery,
    access: FinanceRecordAccess,
  ) {
    const qb = this.receiptRepository
      .createQueryBuilder('receipt')
      .leftJoinAndSelect('receipt.customer', 'customer')
      .leftJoinAndSelect('receipt.invoice', 'invoice')
      .where('receipt.company_id = :companyId', { companyId });
    restrictFinanceDocuments(qb, access, 'receipt');
    this.applyStatusFilter(qb, 'receipt', query);
    return this.paginateFinanceList(qb, query, {
      sortable: {
        receipt_no: 'receipt.receipt_no',
        status: 'receipt.status',
        amount: 'receipt.amount',
        allocated_amount: 'receipt.allocated_amount',
        received_at: 'receipt.received_at',
        created_at: 'receipt.created_at',
        updated_at: 'receipt.updated_at',
      },
      defaultSort: 'created_at',
      searchable: [
        'receipt.receipt_no',
        'receipt.status',
        'receipt.payer_name',
        'receipt.payment_reference',
        'receipt.provider_reference',
        'customer.first_name',
        'customer.last_name',
        'customer.company_name',
      ],
      tieBreaker: 'receipt.id',
    });
  }

  async findReceipt(
    companyId: string,
    id: string,
    access: FinanceRecordAccess,
  ): Promise<Receipt> {
    const receipt = await this.ensureReceipt(companyId, id);
    if (!canAccessFinanceDocument(access, receipt.received_by, receipt))
      throw new NotFoundException('Receipt not found');
    return withPostingStatus(this.dataSource.manager, 'RECEIPT', receipt);
  }

  async findPaymentTransactions(
    companyId: string,
    query: FinanceListQuery,
    access: FinanceRecordAccess,
  ) {
    const qb = this.paymentTransactionRepository
      .createQueryBuilder('payment')
      .leftJoinAndSelect('payment.invoice', 'invoice')
      .leftJoinAndSelect('payment.receipt', 'receipt')
      .where('payment.company_id = :companyId', { companyId });
    restrictFinanceDocuments(qb, access, 'payment');
    if (query.quotation_id) {
      qb.andWhere('invoice.quotation_id = :quotationId', {
        quotationId: query.quotation_id,
      });
    }
    if (query.policy_id) {
      qb.andWhere('invoice.policy_id = :policyId', {
        policyId: query.policy_id,
      });
    }
    this.applyStatusFilter(qb, 'payment', query);
    return this.paginateFinanceList(qb, query, {
      sortable: {
        transaction_no: 'payment.transaction_no',
        provider: 'payment.provider_code',
        provider_code: 'payment.provider_code',
        payer_name: 'payment.payer_name',
        status: 'payment.status',
        amount: 'payment.amount',
        created_at: 'payment.created_at',
        updated_at: 'payment.updated_at',
      },
      defaultSort: 'created_at',
      searchable: [
        'payment.transaction_no',
        'payment.provider',
        'payment.provider_code',
        'payment.provider_reference',
        'payment.provider_transaction_id',
        'payment.internal_reference',
        'payment.payer_name',
        'payment.status',
      ],
      tieBreaker: 'payment.id',
    });
  }

  async findPaymentTransaction(
    companyId: string,
    id: string,
    access: FinanceRecordAccess,
  ): Promise<PaymentTransaction> {
    const payment = await this.ensurePaymentTransaction(companyId, id);
    const invoice =
      payment.invoice?.company_id === companyId ? payment.invoice : null;
    if (!canAccessFinanceDocument(access, payment.created_by, invoice))
      throw new NotFoundException('Payment transaction not found');
    return payment;
  }

  async findRefunds(companyId: string, query: FinanceListQuery) {
    const qb = this.financeRefundRepository
      .createQueryBuilder('refund')
      .where('refund.company_id = :companyId', { companyId });
    this.applyStatusFilter(qb, 'refund', query);
    return this.paginateFinanceList(qb, query, {
      sortable: {
        refund_no: 'refund.refund_no',
        status: 'refund.status',
        amount: 'refund.amount',
        reason: 'refund.reason',
        requested_at: 'refund.requested_at',
        paid_at: 'refund.paid_at',
        created_at: 'refund.created_at',
        updated_at: 'refund.updated_at',
      },
      defaultSort: 'created_at',
      searchable: ['refund.refund_no', 'refund.status', 'refund.reason'],
      tieBreaker: 'refund.id',
    });
  }

  async findRefund(companyId: string, id: string): Promise<FinanceRefund> {
    return this.ensureRefund(companyId, id);
  }

  async findFinanceJournals(scope: TenantDataScope, query: FinanceListQuery) {
    const qb = this.financeJournalEntryRepository
      .createQueryBuilder('journal')
      .leftJoinAndSelect('journal.lines', 'lines')
      .where('journal.company_id = :companyId', { companyId: scope.companyId });
    restrictHistoricalJournals(qb, financeRecordAccess(scope));
    this.applyStatusFilter(qb, 'journal', query);
    return this.paginateFinanceList(qb, query, {
      sortable: {
        journal_no: 'journal.journal_no',
        journal_date: 'journal.journal_date',
        source_type: 'journal.source_type',
        status: 'journal.status',
        description: 'journal.description',
        created_at: 'journal.created_at',
      },
      defaultSort: 'created_at',
      searchable: [
        'journal.journal_no',
        'journal.description',
        'journal.source_type',
        'journal.source_event_id',
      ],
      tieBreaker: 'journal.id',
    });
  }

  async findCommissionTransactions(companyId: string, query: FinanceListQuery) {
    const qb = this.commissionTransactionRepository
      .createQueryBuilder('commission')
      .leftJoinAndSelect('commission.policy', 'policy')
      .leftJoinAndSelect('commission.invoice', 'invoice')
      .leftJoinAndSelect('commission.receipt', 'receipt')
      .leftJoinAndSelect('commission.commission_rule', 'commissionRule')
      .where('commission.company_id = :companyId', { companyId });
    this.applyStatusFilter(qb, 'commission', query);
    return this.paginateFinanceList(qb, query, {
      sortable: {
        accrual_no: 'commission.accrual_no',
        commission_type: 'commission.commission_type',
        status: 'commission.status',
        commission_amount: 'commission.commission_amount',
        paid_amount: 'commission.paid_amount',
        earned_at: 'commission.earned_at',
        paid_at: 'commission.paid_at',
        created_at: 'commission.created_at',
        updated_at: 'commission.updated_at',
      },
      defaultSort: 'created_at',
      searchable: [
        'commission.accrual_no',
        'commission.commission_type',
        'commission.status',
        'policy.policy_no',
      ],
      tieBreaker: 'commission.id',
    });
  }

  async findCommissionTransaction(
    companyId: string,
    id: string,
  ): Promise<CommissionTransaction> {
    return this.ensureCommissionTransaction(companyId, id);
  }

  async findCommissionPayments(companyId: string, query: FinanceListQuery) {
    const qb = this.commissionPaymentRepository
      .createQueryBuilder('payment')
      .leftJoinAndSelect('payment.intermediary_company', 'intermediaryCompany')
      .leftJoinAndSelect('payment.items', 'items')
      .where('payment.company_id = :companyId', { companyId });
    this.applyStatusFilter(qb, 'payment', query);
    return this.paginateFinanceList(qb, query, {
      sortable: {
        payment_no: 'payment.payment_no',
        status: 'payment.status',
        total_amount: 'payment.total_amount',
        allocated_amount: 'payment.allocated_amount',
        paid_at: 'payment.paid_at',
        created_at: 'payment.created_at',
        updated_at: 'payment.updated_at',
      },
      defaultSort: 'created_at',
      searchable: [
        'payment.payment_no',
        'payment.status',
        'payment.payment_method',
        'payment.payment_reference',
      ],
      tieBreaker: 'payment.id',
    });
  }

  async findCommissionPayment(
    companyId: string,
    id: string,
  ): Promise<CommissionPayment> {
    return this.ensureCommissionPayment(companyId, id);
  }
}
