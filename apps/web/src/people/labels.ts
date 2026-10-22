import type { Compensation, EmploymentType, EndReason } from '@crewledger/contracts';
import { formatMoney } from '../shared/money';

export const employmentTypeLabels: Record<EmploymentType, string> = {
  full_time: 'Full time',
  part_time: 'Part time',
  contractor: 'Contractor',
};

export const endReasonLabels: Record<EndReason, string> = {
  resigned: 'Resigned',
  dismissed: 'Dismissed',
  redundant: 'Made redundant',
  contract_ended: 'The contract ended',
  retired: 'Retired',
  other: 'Something else',
};

export const describePay = ({ payType, rate }: Pick<Compensation, 'payType' | 'rate'>) =>
  `${formatMoney(rate)} ${payType === 'salaried' ? 'a year' : 'an hour'}`;
