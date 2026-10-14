import type { ApprovalPolicyStep, ApprovalSubjectType } from '@crewledger/contracts';

/** For companies that did not choose their own. */
export const DEFAULT_CHAINS: Record<ApprovalSubjectType, ApprovalPolicyStep[]> = {
  compensation_change: [{ kind: 'hr_partner' }, { kind: 'payroll_admin' }],
  leave_request: [{ kind: 'line_manager' }],
  // The requester is never asked, so this is a second payroll admin. See ADR 5.
  payroll_run: [{ kind: 'payroll_admin' }],
  timesheet: [{ kind: 'line_manager' }],
};
