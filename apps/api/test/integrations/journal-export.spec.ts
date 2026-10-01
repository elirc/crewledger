import { toDate, type Day } from '@crewledger/dates';
import { JournalExportService } from '../../src/modules/integrations/journal-export.service';
import { startApp, type TestApp } from '../app';

const october = { from: '2026-10-01', to: '2026-11-01' };

describe('JournalExportService', () => {
  let t: TestApp;
  let journals: JournalExportService;
  let companyId: string;
  let lineNo = 0;

  beforeAll(async () => {
    t = await startApp();
    journals = t.app.get(JournalExportService);
  });
  afterAll(() => t.stop());

  beforeEach(async () => {
    await t.reset();
    companyId = await companyWithAccounts();
  });

  async function companyWithAccounts(suffix = '') {
    const { id } = await t.make.company();
    await t.prisma.glAccount.createMany({
      data: [
        { companyId: id, code: '2100', name: `Wages payable${suffix}` },
        { companyId: id, code: '2999', name: `Payroll clearing${suffix}` },
        { companyId: id, code: '6000', name: `Salaries, gross${suffix}` },
      ],
    });
    return id;
  }

  const entry = (day: Day, accountCode: string, amounts: { debit?: number; credit?: number }) => ({
    companyId,
    entryDate: toDate(day),
    accountCode,
    description: 'Payroll',
    debitMinor: amounts.debit ?? 0,
    creditMinor: amounts.credit ?? 0,
    batchRef: 'PR-2026-10',
    lineNo: (lineNo += 1),
  });

  /** 1,234.56 of salaries: 1,000.00 is owed to people and 234.56 waits for the levies. */
  const octoberPayroll = () =>
    t.prisma.glJournalEntry.createMany({
      data: [
        {
          ...entry('2026-10-30', '6000', { debit: 123_456 }),
          description: 'October salaries, "Depot" and office',
        },
        { ...entry('2026-10-30', '2100', { credit: 100_000 }), description: 'October net pay' },
        { ...entry('2026-10-30', '2999', { credit: 23_456 }), description: 'October levies' },
      ],
    });

  it('writes the fixed-width file that finance imports', async () => {
    await octoberPayroll();
    const file = await journals.export(companyId, october, 'fixed');

    expect(file).toMatchObject({ name: 'GL20261031.txt', entryCount: 3, totalMinor: 123_456 });
    const lines = file.text.split('\r\n');
    expect(lines.pop()).toBe('');
    expect(lines.map((line) => line.length)).toEqual(Array(7).fill(122));
    expect(lines.map((line) => line.trimEnd())).toEqual([
      `01GLEXPORT0302${companyId}`,
      '0220261001202610312026',
      '0300000001ACK',
      '20000001202610302100      Wages payable       October net pay               000000000000000000000000100000PR-2026-10',
      '21000002202610302999      Payroll clearing    October levies                000000000000000000000000023456PR-2026-10',
      '20000003202610306000      Salaries, gross     October salaries, "Depot" and 000000000123456000000000000000PR-2026-10',
      '99000003000000000123456000000000123456',
    ]);
  });

  it('writes the same entries as CSV', async () => {
    await octoberPayroll();
    const file = await journals.export(companyId, october, 'csv');

    expect(file).toMatchObject({ name: 'GL20261031.csv', entryCount: 3, totalMinor: 123_456 });
    expect(file.text.split('\r\n')).toEqual([
      'type,line,date,account,account_name,description,debit,credit,batch',
      '20,1,2026-10-30,2100,Wages payable,October net pay,0.00,1000.00,PR-2026-10',
      '21,2,2026-10-30,2999,Payroll clearing,October levies,0.00,234.56,PR-2026-10',
      '20,3,2026-10-30,6000,"Salaries, gross","October salaries, ""Depot"" and office",1234.56,0.00,PR-2026-10',
      '99,3,,,,,1234.56,1234.56,',
      '',
    ]);
  });

  it.each(['fixed', 'csv'] as const)(
    'takes the first day and leaves out the end day (%s)',
    async (format) => {
      const pairs = ['2026-09-30', '2026-10-01', '2026-10-31', '2026-11-01'].map((day, index) => {
        const amount = 10 ** index;
        return [entry(day, '6000', { debit: amount }), entry(day, '2100', { credit: amount })];
      });
      await t.prisma.glJournalEntry.createMany({ data: pairs.flat() });

      // 10 on the 1st and 100 on the 31st. The 1 and the 1,000 are outside.
      const file = await journals.export(companyId, october, format);
      expect(file).toMatchObject({ entryCount: 4, totalMinor: 110 });
    },
  );

  it.each(['fixed', 'csv'] as const)(
    "never shows another company's journal (%s)",
    async (format) => {
      await octoberPayroll();
      const other = await companyWithAccounts(' B');

      const empty = await journals.export(other, october, format);
      expect(empty).toMatchObject({ entryCount: 0, totalMinor: 0 });
      expect(empty.text).not.toContain('October');

      // Both companies use the same account codes. Each entry appears once, with its own name.
      const own = await journals.export(companyId, october, format);
      expect(own.entryCount).toBe(3);
      expect(own.text).not.toContain('Wages payable B');
    },
  );

  it.each(['fixed', 'csv'] as const)(
    'makes no file when it does not balance (%s)',
    async (format) => {
      await t.prisma.glJournalEntry.createMany({
        data: [
          entry('2026-10-30', '6000', { debit: 5_000 }),
          entry('2026-10-30', '2100', { credit: 4_999 }),
        ],
      });
      await expect(journals.export(companyId, october, format)).rejects.toMatchObject({
        status: 422,
        code: 'journal_unbalanced',
      });
    },
  );

  it('refuses a fixed-width file across two years, and allows it as CSV', async () => {
    const winter = { from: '2026-12-01', to: '2027-02-01' };
    await expect(journals.export(companyId, winter, 'fixed')).rejects.toMatchObject({
      status: 422,
      code: 'journal_period_crosses_year',
    });
    await expect(journals.export(companyId, winter, 'csv')).resolves.toMatchObject({
      name: 'GL20270131.csv',
    });
    // December alone ends on the first day of the next year, which is not part of it.
    const december = { from: '2026-12-01', to: '2027-01-01' };
    await expect(journals.export(companyId, december, 'fixed')).resolves.toMatchObject({
      name: 'GL20261231.txt',
    });
  });

  it('refuses input that is not a company ID or a period', async () => {
    await octoberPayroll();
    const anyone = `${companyId}' OR 'a' = 'a`;
    await expect(journals.export(anyone, october, 'csv')).rejects.toThrow(RangeError);
    const always = { from: '2026-10-01', to: "2026-11-01' OR 'a' = 'a" };
    await expect(journals.export(companyId, always, 'csv')).rejects.toThrow(RangeError);
    await expect(
      journals.export(companyId, { from: '2026-10-01', to: '2026-10-01' }, 'csv'),
    ).rejects.toMatchObject({ code: 'journal_period_empty' });
  });

  it('answers exports that run at the same time with their own journals', async () => {
    await octoberPayroll();
    const other = await companyWithAccounts(' B');
    const files = await Promise.all([
      journals.export(companyId, october, 'fixed'),
      journals.export(other, october, 'fixed'),
      journals.export(companyId, october, 'csv'),
    ]);
    expect(files.map((file) => file.entryCount)).toEqual([3, 0, 3]);
    expect(files[1]?.text).toContain(other);
  });

  describe('the journal table', () => {
    const store = (changes: Partial<ReturnType<typeof entry>>) =>
      t.prisma.glJournalEntry.create({
        data: { ...entry('2026-10-30', '6000', { debit: 1 }), ...changes },
      });

    it('refuses a line of a batch that is written a second time', async () => {
      await store({ lineNo: 1 });
      await store({ lineNo: 2 });
      await store({ lineNo: 1, batchRef: 'PR-2026-10-C1' });
      await expect(store({ lineNo: 1 })).rejects.toThrow(
        /gl_journal_entries_company_id_batch_ref_line_no_key/,
      );
    });

    it('refuses an entry on an account of another company', async () => {
      const other = (await t.make.company()).id;
      await expect(store({ companyId: other })).rejects.toThrow(
        /gl_journal_entries_company_id_account_code_fkey/,
      );
    });

    it('takes a debit or a credit, not both and not neither', async () => {
      await store({ debitMinor: 0, creditMinor: 1 });
      const rule = /gl_journal_entries_one_side/;
      await expect(store({ debitMinor: 1, creditMinor: 1 })).rejects.toThrow(rule);
      await expect(store({ debitMinor: 0, creditMinor: 0 })).rejects.toThrow(rule);
    });

    it('refuses what would not fit in the columns of the file', async () => {
      await store({ batchRef: 'B'.repeat(16) });
      await expect(store({ batchRef: 'B'.repeat(17) })).rejects.toThrow(
        /gl_journal_entries_batch_ref_length/,
      );
      const account = (code: string) =>
        t.prisma.glAccount.create({ data: { companyId, code, name: 'Long code' } });
      await account('1'.repeat(10));
      await expect(account('1'.repeat(11))).rejects.toThrow(/gl_accounts_code_length/);
    });
  });
});
