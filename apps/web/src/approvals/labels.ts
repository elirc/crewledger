import type { ApprovalStepKind, ApprovalSubjectType } from '@crewledger/contracts';

export const subjectLabels: Record<ApprovalSubjectType, string> = {
  compensation_change: 'Changes of pay',
  leave_request: 'Time off',
  payroll_run: 'Payroll',
  timesheet: 'Timesheets',
};

/** Who a step is for, as long as it is not their turn and nobody knows the name yet. */
export const stepLabels: Record<ApprovalStepKind, string> = {
  line_manager: 'The manager',
  managers_manager: 'The manager above',
  hr_partner: 'HR',
  payroll_admin: 'Payroll',
  company_admin: 'A company admin',
};
