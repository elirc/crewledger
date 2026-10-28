import type {
  ApprovalPolicyStep,
  ApprovalStepKind,
  ApprovalSubjectType,
} from '@crewledger/contracts';
import type { AssignedRole } from '@crewledger/db';
import type { Role } from '@crewledger/permissions';

interface Requirement {
  /**
   * Whoever decides needs this role on the day they do, also when they stand in for somebody.
   */
  kind: Extract<ApprovalStepKind, AssignedRole>;
  message: string;
}

interface SubjectRules {
  /** For companies that did not choose their own. */
  defaultSteps: ApprovalPolicyStep[];
  required?: Requirement;
}

/** In working hours, eight a day. */
const THREE_DAYS = 24;

/** All that approvals knows about what it is approving. */
const SUBJECTS: Record<ApprovalSubjectType, SubjectRules> = {
  // Pay does not go to someone else by itself, because each approver gets to see the amounts.
  compensation_change: { defaultSteps: [{ kind: 'hr_partner' }, { kind: 'payroll_admin' }] },
  leave_request: { defaultSteps: [{ kind: 'line_manager', escalateAfterHours: THREE_DAYS }] },
  payroll_run: {
    defaultSteps: [{ kind: 'payroll_admin' }],
    // The requester is never asked and cannot stand in for whoever is, so this is always a
    // second one. See ADR 5.
    required: {
      kind: 'payroll_admin',
      message: 'A payroll run needs the approval of a second payroll admin',
    },
  },
  timesheet: { defaultSteps: [{ kind: 'line_manager', escalateAfterHours: THREE_DAYS }] },
};

/** `subject_type` is text in the database, and only `start` writes it. */
export const rulesFor = (subjectType: string) => SUBJECTS[subjectType as ApprovalSubjectType];

/** The steps that nobody with only these roles may decide, not even when they were asked. */
export const closedTo = (roles: Role[]) =>
  Object.entries(SUBJECTS).flatMap(([subjectType, { required }]) =>
    required && !roles.includes(required.kind)
      ? [{ kind: required.kind, request: { subjectType } }]
      : [],
  );
