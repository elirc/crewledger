import type { Db, PayDetails, PayScheduleAssignment } from '@crewledger/db';
import type { DatedTable, Whose } from '../people';

const current = (whose: Whose) =>
  ({ where: { ...whose, supersededAt: null }, orderBy: { effectiveFrom: 'asc' } }) as const;

// These tables outlast the employment, so nothing in them ends together with it.
const read = <Row extends object>(rows: Row[]) =>
  rows.map((row) => ({ ...row, endsWithEmployment: false }));
const written = <Version extends { endsWithEmployment: boolean }>(versions: Version[]) =>
  versions.map(({ endsWithEmployment: _never, ...version }) => version);

export type AssignmentFact = Pick<PayScheduleAssignment, 'scheduleId'>;
const assignmentFact = ({ scheduleId }: AssignmentFact) => ({ scheduleId });

export const scheduleAssignments = (db: Db): DatedTable<AssignmentFact> => ({
  outlastsEmployment: true,
  rows: async (whose) => read(await db.payScheduleAssignment.findMany(current(whose))),
  fact: assignmentFact,
  supersede: (whose, ids, supersededAt) =>
    db.payScheduleAssignment.updateMany({
      where: { ...whose, id: { in: ids } },
      data: { supersededAt },
    }),
  insert: (versions) => db.payScheduleAssignment.createMany({ data: written(versions) }),
});

export type PayDetailsFact = Pick<PayDetails, 'levyCategory' | 'pensionRateBps'>;
export const payDetailsFact = ({ levyCategory, pensionRateBps }: PayDetailsFact) => ({
  levyCategory,
  pensionRateBps,
});

export const payDetails = (db: Db): DatedTable<PayDetailsFact> => ({
  outlastsEmployment: true,
  rows: async (whose) => read(await db.payDetails.findMany(current(whose))),
  fact: payDetailsFact,
  supersede: (whose, ids, supersededAt) =>
    db.payDetails.updateMany({ where: { ...whose, id: { in: ids } }, data: { supersededAt } }),
  insert: (versions) => db.payDetails.createMany({ data: written(versions) }),
});
