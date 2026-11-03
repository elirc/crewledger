import { startApp, type TestApp } from '../app';
import { fernhill, type Fernhill } from '../approvals/fernhill';
import { answer, at, save, submit, urlOf, weekOf, work } from './helpers';

const WEDNESDAY = 3;
const SUNDAY = 7;

describe('a company that changes the day on which its weeks start', () => {
  let t: TestApp;
  let f: Fernhill;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());
  beforeEach(async () => {
    await t.reset();
    f = await fernhill(t);
    at(t, '2026-11-12T15:00:00Z');
  });
  afterEach(() => jest.restoreAllMocks());

  const startOn = (weekStartsOn: number) =>
    f.ines.client.patch('/api/app/company').send({ weekStartsOn }).expect(200);
  const daysOf = async (day: string) => {
    const { from, to } = await weekOf(f.petra, day);
    return [from, to];
  };

  it('keeps the weeks that exist, with everything in them', async () => {
    const approved = await save(f.petra, '2026-10-26', [work('2026-10-26'), work('2026-11-01')]);
    await submit(f.petra, '2026-10-26');
    await answer(t, f.hana, 'approve');
    const draft = await save(f.petra, '2026-11-02', [work('2026-11-08')]);

    await startOn(SUNDAY);
    expect(await weekOf(f.petra, '2026-11-01')).toMatchObject({
      id: approved.id,
      from: '2026-10-26',
      to: '2026-11-02',
      status: 'approved',
      totalMinutes: 960,
    });
    // The 8th would start a week now. It stays where it was, and the draft can still be used.
    const entries = [work('2026-11-02'), work('2026-11-08', 60)];
    expect(await save(f.petra, '2026-11-08', entries)).toMatchObject({
      id: draft.id,
      from: '2026-11-02',
      to: '2026-11-09',
      entries,
    });
    expect(await t.prisma.timesheet.count()).toBe(2);
  });

  it('has one short week, and then weeks that start on the new day', async () => {
    await save(f.petra, '2026-10-26', [work('2026-11-01')]);
    await startOn(WEDNESDAY);
    expect(await daysOf('2026-11-03')).toEqual(['2026-11-02', '2026-11-04']);
    expect(await daysOf('2026-11-04')).toEqual(['2026-11-04', '2026-11-11']);

    const short = await save(f.petra, '2026-11-03', [work('2026-11-02'), work('2026-11-03')]);
    expect(short).toMatchObject({ from: '2026-11-02', to: '2026-11-04' });
    // Not in this week any more, although it is less than seven days after its start.
    await f.petra.client
      .put(urlOf(f.petra, '2026-11-02'))
      .send({ entries: [work('2026-11-04')] })
      .expect(400);
    expect(await save(f.petra, '2026-11-04', [work('2026-11-04')])).toMatchObject({
      from: '2026-11-04',
      to: '2026-11-11',
    });
  });

  it('changes nothing for someone without a week nearby', async () => {
    await save(f.hana, '2026-10-26', [work('2026-10-26')]);
    await startOn(WEDNESDAY);
    expect(await daysOf('2026-11-02')).toEqual(['2026-10-28', '2026-11-04']);
  });

  it('cannot put a day in two weeks, whatever the code does', async () => {
    const { companyId } = f;
    const week = (employeeId: string, from: string, to: string) =>
      t.prisma.timesheet.create({
        data: { companyId, employeeId, weekStart: new Date(from), weekEnd: new Date(to) },
      });
    const { id } = f.petra.employee;
    await week(id, '2026-10-26', '2026-11-02');
    await expect(week(id, '2026-11-01', '2026-11-08')).rejects.toThrow('timesheets_no_overlap');
    await expect(week(id, '2026-11-02', '2026-11-10')).rejects.toThrow('timesheets_week');
    await expect(week(id, '2026-11-02', '2026-11-02')).rejects.toThrow('timesheets_week');
    await week(id, '2026-11-02', '2026-11-09');
    await week(f.hana.employee.id, '2026-11-01', '2026-11-08');
  });
});
