import type { EmploymentStatus } from '@crewledger/contracts';

export const statusLabels: Record<EmploymentStatus, string> = {
  active: 'Working here',
  starting: 'Starting soon',
  left: 'Left the company',
};
