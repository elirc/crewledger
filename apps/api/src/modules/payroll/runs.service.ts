import { Injectable } from '@nestjs/common';
import type {
  CreatePayrollRun,
  Page,
  PayrollRunQuery,
  PayrollRunSummary,
} from '@crewledger/contracts';
import { toDay } from '@crewledger/dates';
import type { Prisma } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { Clock } from '../../platform/clock';
import { DirectoryService } from '../../platform/directory.service';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { AuditService } from '../audit';
import { CompaniesService } from '../companies';
import { assertCanBe, lockRun, referenceOf } from './run-state';

const withPeriod = {
  period: { include: { schedule: { select: { id: true, name: true } } } },
} satisfies Prisma.PayrollRunInclude;
type RunWithPeriod = Prisma.PayrollRunGetPayload<{ include: typeof withPeriod }>;

/** One run pays the people on a schedule for one period. */
@Injectable()
export class PayrollRunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly companies: CompaniesService,
    private readonly directory: DirectoryService,
  ) {}

  /** Newest first. */
  async list(
    actor: UserActor,
    { cursor, limit }: PayrollRunQuery,
  ): Promise<Page<PayrollRunSummary>> {
    this.access.assertCompany(actor, 'payroll.read');
    const rows = await this.prisma.client.payrollRun.findMany({
      where: { companyId: actor.companyId, id: { lt: cursor } },
      orderBy: { id: 'desc' },
      take: limit + 1,
      include: withPeriod,
    });
    const page = rows.slice(0, limit);
    return {
      items: await this.summaries(actor, page),
      nextCursor: rows.length > page.length ? page.at(-1)!.id : null,
    };
  }

  async read(actor: UserActor, id: string): Promise<PayrollRunSummary> {
    this.access.assertCompany(actor, 'payroll.read');
    const { companyId } = actor;
    const run = await this.prisma.client.payrollRun.findUnique({
      where: { companyId_id: { companyId, id } },
      include: withPeriod,
    });
    if (!run) throw AppError.notFound('The payroll run');
    const [summary] = await this.summaries(actor, [run]);
    return summary!;
  }

  /** The regular run for a period. There is only one, unless it is cancelled. */
  async create(actor: UserActor, { periodId }: CreatePayrollRun): Promise<PayrollRunSummary> {
    this.access.assertCompany(actor, 'payroll.run');
    const { companyId, userId: createdBy, today } = actor;
    const id = await this.prisma.transaction(async (tx) => {
      const period = await tx.payPeriod.findUnique({
        where: { companyId_id: { companyId, id: periodId } },
      });
      if (!period) throw AppError.notFound('The pay period');
      // The periods are there for a year ahead, and nothing in them has happened yet.
      if (toDay(period.startDate) > today) {
        throw AppError.invalid(
          'period_not_started',
          `This period starts on ${toDay(period.startDate)}`,
          [{ path: 'periodId', message: 'Choose a period that has started' }],
        );
      }
      // Two runs that are created at once must not get the same number.
      await this.companies.lock(tx, companyId);
      const existing = await tx.payrollRun.findFirst({
        where: { companyId, periodId, kind: 'regular', status: { not: 'cancelled' } },
      });
      if (existing) {
        const message = `${referenceOf(existing)} is the run for this period`;
        throw AppError.conflict('run_exists', message, [{ path: 'periodId', message }]);
      }
      const { _max: last } = await tx.payrollRun.aggregate({
        where: { companyId },
        _max: { number: true },
      });
      const run = await tx.payrollRun.create({
        data: {
          companyId,
          periodId,
          kind: 'regular',
          number: (last.number ?? 0) + 1,
          createdBy,
          createdAt: this.clock.now(),
        },
      });
      const target = { type: 'payroll_run', id: run.id, companyId };
      await this.audit.record(tx, actor, 'payroll_run.created', target, {
        reference: referenceOf(run),
        periodId,
      });
      return run.id;
    });
    return this.read(actor, id);
  }

  /** Makes room for another run for the same period. The number is not used again. */
  async cancel(actor: UserActor, id: string): Promise<PayrollRunSummary> {
    this.access.assertCompany(actor, 'payroll.run');
    const { companyId } = actor;
    await this.prisma.transaction(async (tx) => {
      const run = await lockRun(tx, companyId, id);
      assertCanBe('cancelled', run);
      await tx.payrollRun.update({
        where: { companyId_id: { companyId, id } },
        data: { status: 'cancelled' },
      });
      const target = { type: 'payroll_run', id, companyId };
      await this.audit.record(tx, actor, 'payroll_run.cancelled', target, {
        reference: referenceOf(run),
        from: run.status,
      });
    });
    return this.read(actor, id);
  }

  private async summaries(actor: UserActor, runs: RunWithPeriod[]): Promise<PayrollRunSummary[]> {
    const { companyId } = actor;
    const { currency } = await this.companies.details(companyId);
    const accounts = await this.directory.accounts(
      this.prisma.client,
      companyId,
      runs.map((run) => run.createdBy),
    );
    return runs.map((run) => {
      const { id, startDate, endDate, payDate, schedule } = run.period;
      return {
        id: run.id,
        reference: referenceOf(run),
        kind: run.kind,
        status: run.status,
        schedule,
        period: {
          id,
          startDate: toDay(startDate),
          endDate: toDay(endDate),
          payDate: toDay(payDate),
        },
        createdBy: { id: run.createdBy, name: accounts.get(run.createdBy)!.name },
        createdAt: run.createdAt.toISOString(),
        currency,
        totals: totalsOf(run),
      };
    });
  }
}

/** The database makes sure that a run with a preview has all of them. */
function totalsOf(run: PayrollRunTotals): PayrollRunSummary['totals'] {
  if (run.calculatedAt === null) return null;
  return {
    calculatedAt: run.calculatedAt.toISOString(),
    payslips: run.payslipCount!,
    grossMinor: Number(run.grossMinor),
    netMinor: Number(run.netMinor),
    costMinor: Number(run.costMinor),
  };
}

type PayrollRunTotals = Pick<
  RunWithPeriod,
  'calculatedAt' | 'payslipCount' | 'grossMinor' | 'netMinor' | 'costMinor'
>;
