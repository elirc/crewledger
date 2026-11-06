/** The matrix in docs/permissions.md, as data. A test keeps the two equal. See ADR 7. */
export const ROLES = [
  'employee',
  'former_employee',
  'manager',
  'hr_partner',
  'payroll_admin',
  'company_admin',
  'system_admin',
] as const;
export type Role = (typeof ROLES)[number];

/** Whose records a role may act on. */
export type Scope = 'self' | 'line' | 'dept' | 'company' | 'all';

type Row = readonly [
  employee: Scope | '-',
  formerEmployee: Scope | '-',
  manager: Scope | '-',
  hrPartner: Scope | '-',
  payrollAdmin: Scope | '-',
  companyAdmin: Scope | '-',
  systemAdmin: Scope | '-',
];

export const matrix = {
  'company.read': ['company', '-', 'company', 'company', 'company', 'company', 'all'],
  'company.update': ['-', '-', '-', '-', '-', 'company', 'all'],
  'company.create': ['-', '-', '-', '-', '-', '-', 'all'],
  'user.read': ['-', '-', '-', '-', '-', 'company', 'all'],
  'user.assign_role': ['-', '-', '-', '-', '-', 'company', 'all'],
  'org.read': ['company', '-', 'company', 'company', 'company', 'company', '-'],
  'org.update': ['-', '-', '-', 'dept', '-', 'company', '-'],
  'employee.read': ['company', 'self', 'company', 'company', 'company', 'company', '-'],
  'employee.read_private': ['self', 'self', '-', 'dept', 'company', 'company', '-'],
  'employee.read_national_id': ['self', 'self', '-', '-', 'company', '-', '-'],
  'employee.update': ['-', '-', '-', 'dept', '-', 'company', '-'],
  'contact_details.update': ['self', '-', '-', '-', '-', '-', '-'],
  'employee.hire': ['-', '-', '-', 'dept', '-', 'company', '-'],
  'employee.terminate': ['-', '-', '-', 'dept', '-', 'company', '-'],
  'compensation.read': ['self', '-', 'line', 'dept', 'company', '-', '-'],
  'compensation.propose': ['-', '-', 'line', 'dept', '-', '-', '-'],
  'pay_details.read': ['self', '-', '-', '-', 'company', '-', '-'],
  'pay_details.update': ['self', '-', '-', '-', 'company', '-', '-'],
  'bank_account.read': ['self', '-', '-', '-', 'company', '-', '-'],
  'bank_account.update': ['self', '-', '-', '-', 'company', '-', '-'],
  'checklist.read': ['self', '-', 'line', 'dept', '-', 'company', '-'],
  'checklist.update': ['self', '-', 'line', 'dept', '-', 'company', '-'],
  'document.read': ['self', 'self', '-', 'dept', '-', 'company', '-'],
  'document.upload': ['self', '-', '-', 'dept', '-', 'company', '-'],
  'timesheet.read': ['self', '-', 'line', 'dept', 'company', '-', '-'],
  'timesheet.submit': ['self', '-', '-', '-', '-', '-', '-'],
  'overtime_policy.update': ['-', '-', '-', '-', '-', 'company', '-'],
  'leave.read': ['self', '-', 'line', 'dept', 'company', '-', '-'],
  'leave.request': ['self', '-', '-', '-', '-', '-', '-'],
  'leave.adjust': ['-', '-', '-', 'dept', '-', '-', '-'],
  'leave_policy.update': ['-', '-', '-', '-', '-', 'company', '-'],
  'approval_policy.update': ['-', '-', '-', '-', '-', 'company', '-'],
  'pay_schedule.update': ['-', '-', '-', '-', 'company', '-', '-'],
  'payroll.read': ['-', '-', '-', '-', 'company', '-', '-'],
  'payroll.run': ['-', '-', '-', '-', 'company', '-', '-'],
  'payslip.read': ['self', 'self', '-', '-', 'company', '-', '-'],
  'benefit_plan.read': ['company', '-', 'company', 'company', 'company', 'company', '-'],
  'benefit_plan.update': ['-', '-', '-', '-', '-', 'company', '-'],
  'enrolment.read': ['self', '-', '-', 'dept', 'company', '-', '-'],
  'enrolment.update': ['self', '-', '-', '-', '-', '-', '-'],
  'report.headcount': ['-', '-', 'line', 'dept', 'company', 'company', '-'],
  'report.turnover': ['-', '-', '-', 'dept', '-', 'company', '-'],
  'report.payroll_cost': ['-', '-', '-', '-', 'company', 'company', '-'],
  'audit.read': ['-', '-', '-', '-', '-', 'company', 'all'],
  'api_key.manage': ['-', '-', '-', '-', '-', 'company', '-'],
  'integration.manage': ['-', '-', '-', '-', 'company', 'company', '-'],
} as const satisfies Record<string, Row>;

export type Permission = keyof typeof matrix;
export const PERMISSIONS = Object.keys(matrix) as Permission[];

/** Every scope that the given roles have together. Empty means the answer is no. */
export function scopesFor(roles: Iterable<Role>, permission: Permission): Set<Scope> {
  const row: Row = matrix[permission];
  const scopes = new Set<Scope>();
  for (const role of roles) {
    const scope = row[ROLES.indexOf(role)];
    if (scope !== undefined && scope !== '-') scopes.add(scope);
  }
  return scopes;
}
