import type { EmploymentStatus } from '@crewledger/contracts';
import { Badge } from '../shared/ui';

export const statusLabels: Record<EmploymentStatus, string> = {
  active: 'Working here',
  starting: 'Starting soon',
  left: 'Left the company',
};

const tones = { active: 'good', starting: 'warning', left: 'neutral' } as const;

export function StatusBadge({ status }: { status: EmploymentStatus }) {
  return <Badge tone={tones[status]}>{statusLabels[status]}</Badge>;
}
