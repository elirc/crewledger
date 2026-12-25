import type { AuditLogEntry } from '@crewledger/contracts';
import { formatDay, lastDay } from '../shared/dates';
import { formatHours } from '../shared/hours';

/** What the API records today. It can send others, and those are shown the way they come. */
export const actionLabels: Record<string, string> = {
  'approval_delegation.created': 'Stand-in added',
  'approval_delegation.revoked': 'Stand-in ended',
  'approval_policy.updated': 'Approval steps changed',
  'bank_account.changed': 'Bank account changed',
  'bank_account.read': 'Bank account number opened',
  'checklist_task.completed': 'Checklist task ticked off',
  'checklist_task.reopened': 'Checklist task opened again',
  'company.created': 'Company created',
  'company.reactivated': 'Company opened again',
  'company.suspended': 'Company suspended',
  'company.updated': 'Company details changed',
  'compensation.changed': 'Pay changed',
  'department.moved': 'Department moved',
  'document.corrected': 'Document corrected',
  'document.opened': 'Document opened',
  'document.removed': 'Document removed',
  'document.uploaded': 'Document added',
  'employee.contact_updated': 'Contact details changed',
  'employee.hired': 'Someone hired',
  'employee.terminated': 'Employment ended',
  'employee.termination_undone': 'End of employment taken back',
  'holiday.added': 'Public holiday added',
  'holiday.removed': 'Public holiday removed',
  'holiday_calendar.chosen': 'Holiday calendar chosen',
  'holiday_calendar.created': 'Holiday calendar created',
  'job.changed': 'Job changed',
  'leave.adjusted': 'Leave balance corrected',
  'leave_type.created': 'Type of leave added',
  'leave_type.updated': 'Type of leave changed',
  'manager.changed': 'Manager changed',
  'overtime_policy.changed': 'Overtime rules changed',
  'pay_details.changed': 'Pay details changed',
  'pay_schedule.assigned': 'Pay schedule chosen',
  'pay_schedule.created': 'Pay schedule added',
  'pay_schedule.updated': 'Pay schedule changed',
  'user.roles_changed': 'Roles changed',
};

export function describeActor({ type, name }: AuditLogEntry['actor']): string {
  if (type === 'system') return 'Crewledger';
  if (type === 'apiKey') return 'An API key';
  // The API does not say who works for support.
  return name ?? 'Crewledger support';
}

/** The person an entry is about, when it is about one. */
export function employeeOf({ target, details }: AuditLogEntry): string | null {
  if (target.type === 'employee') return target.id;
  return typeof details.employeeId === 'string' ? details.employeeId : null;
}

const isDay = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const isId = (value: unknown) =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(value);

const firstDays = new Set(['startDate', 'effectiveFrom', 'from']);
/** These name the first day that something is over, like everywhere in the API. */
const endDays = new Set(['endDate', 'effectiveTo', 'to']);

/**
 * The part of the details that says something to a person, in words. What is left out, such as
 * IDs, is in the raw details next to it.
 */
export function describeDetails(details: AuditLogEntry['details']): string[] {
  return Object.entries(details).flatMap(([key, value]) => {
    if (isDay(value)) {
      if (endDays.has(key)) return `Last day: ${formatDay(lastDay(value))}`;
      return `${firstDays.has(key) ? 'First day' : words(key)}: ${formatDay(value)}`;
    }
    // Which fields changed. What was in them is not always for everyone who reads this.
    if (key === 'changes' && typeof value === 'object' && value !== null) {
      return `Changed: ${Object.keys(value).map(lowerWords).join(', ')}`;
    }
    if (Array.isArray(value)) {
      const readable = value.filter((one) => typeof one === 'string' && !isId(one));
      return readable.length > 0 ? `${words(key)}: ${readable.map(lowerWords).join(', ')}` : [];
    }
    if (typeof value === 'boolean') return `${words(key)}: ${value ? 'yes' : 'no'}`;
    if (typeof value === 'number') {
      return /minutes$/i.test(key)
        ? `${words(key.replace(/minutes$/i, 'Hours'))}: ${formatHours(value)}`
        : `${words(key)}: ${value}`;
    }
    if (typeof value === 'string' && !isId(value)) {
      // One of our own words, such as `id_check`. What somebody typed stays as it is.
      const isWord = /^[a-z]+(_[a-z]+)+$/.test(value);
      return `${words(key)}: ${isWord ? lowerWords(value) : value}`;
    }
    return [];
  });
}

/** `rolesAdded` and `hr_partner` as "roles added" and "hr partner". */
const lowerWords = (name: string) =>
  name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replaceAll('_', ' ')
    .toLowerCase();

function words(name: string): string {
  const text = lowerWords(name);
  return text.charAt(0).toUpperCase() + text.slice(1);
}
