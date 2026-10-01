import { employedOn, inForceOn } from '../../src/platform/history';
import { startApp, type TestApp } from '../app';

const today = '2026-10-01';

describe('conditions for dated records', () => {
  let t: TestApp;
  let companyId: string;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());
  beforeEach(async () => {
    await t.reset();
    companyId = (await t.make.company()).id;
  });

  // The factory gives the job the same first and last day as the employment.
  it.each([
    ['started yesterday', '2026-09-30', undefined, true],
    ['starts today', '2026-10-01', undefined, true],
    ['starts tomorrow', '2026-10-02', undefined, false],
    ['ended yesterday', '2026-01-01', '2026-09-30', false],
    ['has today as the first day it is over', '2026-01-01', '2026-10-01', false],
    ['has today as its last day', '2026-01-01', '2026-10-02', true],
    ['lasts only today', '2026-10-01', '2026-10-02', true],
  ])('something that %s', async (_, startDate, endDate, counts) => {
    const { id } = await t.make.employee(companyId, { startDate, endDate });
    const employed = await t.prisma.employee.count({ where: { id, ...employedOn(today) } });
    const jobs = await t.prisma.jobAssignment.count({
      where: { employeeId: id, ...inForceOn(today) },
    });
    expect({ employed, jobs }).toEqual({ employed: Number(counts), jobs: Number(counts) });
  });

  it('a row that was superseded does not apply', async () => {
    const { id } = await t.make.employee(companyId);
    await t.prisma.jobAssignment.updateMany({
      where: { employeeId: id },
      data: { supersededAt: new Date() },
    });
    const where = { employeeId: id, ...inForceOn(today) };
    expect(await t.prisma.jobAssignment.count({ where })).toBe(0);
  });

  it('keeps its own OR next to one of the caller', async () => {
    const left = await t.make.employee(companyId, { lastName: 'Gone', endDate: '2026-03-01' });
    const where = { OR: [{ id: left.id }, { lastName: 'Gone' }], ...employedOn(today) };
    expect(await t.prisma.employee.count({ where })).toBe(0);
  });
});
