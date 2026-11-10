import type { PayrollRunStatus } from '@crewledger/contracts';
import type { Db, PayrollRun } from '@crewledger/db';
import { AppError } from '../../platform/problem';

/** What people do with a run, and the states in which they can. See docs/architecture.md. */
const POSSIBLE = {
  cancelled: ['draft', 'calculation_failed', 'preview'],
} as const satisfies Record<string, readonly PayrollRunStatus[]>;

const IN_WORDS: Record<PayrollRunStatus, string> = {
  draft: 'has not been calculated yet',
  calculating: 'is being calculated',
  calculation_failed: 'could not be calculated',
  preview: 'has been calculated already',
  approved: 'has been approved',
  finalising: 'is being finalised',
  finalise_failed: 'is being finalised',
  finalised: 'has been finalised',
  cancelled: 'has been cancelled',
};

export function assertCanBe(action: keyof typeof POSSIBLE, { status }: PayrollRun): void {
  const possible: readonly PayrollRunStatus[] = POSSIBLE[action];
  if (possible.includes(status)) return;
  throw AppError.conflict(
    'run_status',
    `This run ${IN_WORDS[status]}, so it cannot be ${action} now`,
  );
}

/** Does not check who is asking. */
export async function findRun(db: Db, companyId: string, id: string): Promise<PayrollRun> {
  const run = await db.payrollRun.findUnique({ where: { companyId_id: { companyId, id } } });
  if (!run) throw AppError.notFound('The payroll run');
  return run;
}

/**
 * Whoever changes the status of a run takes this first. NO KEY, because every payslip that is
 * written takes a key share lock on its run and must not wait.
 */
export async function lockRun(tx: Db, companyId: string, id: string): Promise<PayrollRun> {
  await tx.$queryRaw`
    SELECT 1 FROM payroll_runs
    WHERE company_id = ${companyId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`;
  return findRun(tx, companyId, id);
}

/**
 * What people call a run. Finance gets it as the batch of the journal entries, and their import
 * takes 16 characters.
 */
export const referenceOf = ({ number }: Pick<PayrollRun, 'number'>) =>
  `PR-${String(number).padStart(5, '0')}`;
