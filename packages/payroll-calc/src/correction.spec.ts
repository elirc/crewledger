import { calculateCorrection, calculatePayslip, type Payslip } from '.';
import { amounts, item, monthly, salaried } from './fixtures';

const at = (annualSalaryMinor: number) => calculatePayslip(monthly([salaried(annualSalaryMinor)]));
/** `paid` is the regular payslip, followed by the corrections. */
const correct = (paid: Payslip[], recalculated: Payslip, arrearsOwedMinor = 0) => {
  const [regular = null, ...corrections] = paid;
  return calculateCorrection({ regular, corrections, arrearsOwedMinor }, recalculated);
};

describe('a correction', () => {
  it('has the differences in gross, taxable pay, deductions and employer costs', () => {
    expect(correct([at(54_000_00)], at(57_000_00))).toEqual({
      grossMinor: 250_00,
      taxableMinor: 237_50,
      netMinor: 159_87,
      arrearsInMinor: 0,
      arrearsOutMinor: 0,
      lines: [
        { kind: 'earning', code: 'SALARY', amountMinor: 250_00 },
        { kind: 'deduction', code: 'PENSION', amountMinor: 12_50 },
        { kind: 'deduction', code: 'SOLIDARITY', amountMinor: 8_75 },
        { kind: 'deduction', code: 'INCOME_LEVY', amountMinor: 68_88 },
        { kind: 'employer', code: 'EMPLOYER_PENSION', amountMinor: 10_00 },
        { kind: 'employer', code: 'EMPLOYER_SOLIDARITY', amountMinor: 13_13 },
      ],
    });
  });

  it('counts earlier corrections as paid', () => {
    const first = correct([at(54_000_00)], at(57_000_00));
    const second = correct([at(54_000_00), first], at(60_000_00));
    // 60,000 a year is 3,762.50 net, and 3,442.75 + 159.87 have been paid.
    expect(second.netMinor).toBe(159_88);
    expect(amounts(second).slice(0, 4)).toEqual([
      ['SALARY', 250_00],
      ['PENSION', 12_50],
      ['SOLIDARITY', 8_75],
      ['INCOME_LEVY', 68_87],
    ]);

    const third = correct([at(54_000_00), first, second], at(60_000_00));
    expect(third).toMatchObject({ grossMinor: 0, taxableMinor: 0, netMinor: 0, lines: [] });
  });

  it('compares codes, not segments', () => {
    const raised = calculatePayslip(
      monthly([
        salaried(60_000_00, { to: '2026-10-15' }),
        salaried(66_000_00, { from: '2026-10-15' }),
      ]),
    );
    const { lines } = correct([at(60_000_00)], raised);
    expect(lines.filter(({ kind }) => kind === 'earning')).toEqual([
      { kind: 'earning', code: 'SALARY', amountMinor: 272_73 },
    ]);
  });

  it('pays everything to someone whom the run missed', () => {
    const first = correct([], at(54_000_00));
    expect(first).toEqual(at(54_000_00));

    const paid = { regular: null, corrections: [first], arrearsOwedMinor: 0 };
    expect(calculateCorrection(paid, at(57_000_00)).netMinor).toBe(159_87);
  });

  it('can pay more after a lower gross', () => {
    // 53,500 in category B: 4,458.33 - 222.92 - 156.04 - 618.27 is 3,461.10.
    const recalculated = calculatePayslip(monthly([salaried(53_500_00)], { levyCategory: 'B' }));
    const correction = correct([at(54_000_00)], recalculated);
    expect(correction).toMatchObject({ grossMinor: -41_67, netMinor: 18_35, arrearsOutMinor: 0 });
    expect(amounts(correction).slice(0, 4)).toEqual([
      ['SALARY', -41_67],
      ['PENSION', -2_08],
      ['SOLIDARITY', -1_46],
      ['INCOME_LEVY', -56_48],
    ]);
  });
});

describe('a correction with a negative total', () => {
  const lowered = correct([at(57_000_00)], at(54_000_00));

  it('takes nothing back from the bank account and becomes arrears', () => {
    expect(lowered).toMatchObject({ grossMinor: -250_00, netMinor: 0, arrearsOutMinor: 159_87 });
    expect(amounts(lowered)).toEqual([
      ['SALARY', -250_00],
      ['PENSION', -12_50],
      ['SOLIDARITY', -8_75],
      ['INCOME_LEVY', -68_88],
      ['ARREARS', -159_87],
      ['EMPLOYER_PENSION', -10_00],
      ['EMPLOYER_SOLIDARITY', -13_13],
    ]);
  });

  it('is undone by clearing what is still owed and paying back what was collected', () => {
    const paid = [at(57_000_00), lowered];
    const stillOwed = correct(paid, at(57_000_00), 159_87);
    expect(stillOwed).toMatchObject({ grossMinor: 250_00, netMinor: 0, arrearsOutMinor: 0 });
    expect(stillOwed.lines).toContainEqual({
      kind: 'deduction',
      code: 'ARREARS',
      amountMinor: 159_87,
    });

    const collected = correct(paid, at(57_000_00), 0);
    expect(collected).toMatchObject({ grossMinor: 250_00, netMinor: 159_87, arrearsOutMinor: 0 });
    expect(collected.lines.map(({ code }) => code)).not.toContain('ARREARS');
  });

  it('leaves no more owing than the last correction said', () => {
    // 100.00 of the 159.87 was collected before a second correction that changed nothing.
    const unchanged = correct([at(57_000_00), lowered], at(54_000_00), 59_87);
    expect(unchanged).toMatchObject({ netMinor: 0, arrearsOutMinor: 59_87, lines: [] });

    const paid = [at(57_000_00), lowered, unchanged];
    expect(correct(paid, at(57_000_00), 59_87).netMinor).toBe(100_00);
    expect(() => correct(paid, at(57_000_00), 59_88)).toThrow(/more than this period left owing/);
  });
});

describe('a correction of a period that added arrears', () => {
  // The last worked example, with twice the salary: 272.73 - 13.64 - 9.55 - 90.00 - 60.00 is
  // 99.54. Then the life cover fits, and the 25.23 should never have been arrears.
  const oneDay = (annualSalaryMinor: number, lifeCover = 60_00) =>
    calculatePayslip(
      monthly([salaried(annualSalaryMinor, { from: '2026-10-30' })], {
        preTaxBenefits: [item('BENEFIT_HEALTH', 90_00)],
        postTaxBenefits: [item('BENEFIT_LIFE', lifeCover)],
      }),
    );
  const paid = oneDay(36_000_00);
  const shouldBe = oneDay(72_000_00);

  it.each([
    ['writes off all of it when nothing was collected since', 25_23, 99_54, undefined],
    ['pays back what was collected and writes off the rest', 10_00, 114_77, -15_23],
    ['pays back all of it when everything was collected', 0, 124_77, -25_23],
  ])('%s', (_, owed, net, arrearsLine) => {
    const correction = correct([paid], shouldBe, owed);
    expect(correction).toMatchObject({
      netMinor: net,
      arrearsInMinor: owed,
      arrearsOutMinor: 0,
    });
    expect(correction.lines.find(({ code }) => code === 'ARREARS')?.amountMinor).toBe(arrearsLine);
    expect(amounts(correction).slice(0, 4)).toEqual([
      ['SALARY', 136_37],
      ['PENSION', 6_82],
      ['SOLIDARITY', 4_78],
      ['BENEFIT_LIFE', 25_23],
    ]);
  });

  it('can change the arrears without a single line', () => {
    // Life cover should have cost 50.00. Only 34.77 could be taken, then and now.
    const cheaper = oneDay(36_000_00, 50_00);
    expect(correct([paid], cheaper, 25_23)).toEqual({
      grossMinor: 0,
      taxableMinor: 0,
      netMinor: 0,
      arrearsInMinor: 25_23,
      arrearsOutMinor: 15_23,
      lines: [],
    });
    const collected = correct([paid], cheaper, 0);
    expect(collected).toMatchObject({ netMinor: 10_00, arrearsOutMinor: 0 });
    expect(amounts(collected)).toEqual([['ARREARS', -10_00]]);
  });

  it('refuses more arrears than the period added', () => {
    expect(() => correct([paid], shouldBe, 25_24)).toThrow(/more than this period left owing/);
    expect(() => correct([paid], shouldBe, -1)).toThrow(RangeError);
  });

  it('pays only what is left when gross was below zero', () => {
    // 3,500.00 - 225.00 - 122.50 - 409.50 is 2,743.00, and the 500.00 was never paid out.
    const recovered = (amountMinor: number) =>
      calculatePayslip(
        monthly([salaried(54_000_00)], { oneOffs: [item('RECOVERY', amountMinor)] }),
      );
    const payslips = [recovered(-5_000_00)];
    const less = recovered(-1_000_00);
    expect(correct(payslips, less, 500_00)).toMatchObject({
      netMinor: 2_743_00,
      arrearsOutMinor: 0,
    });
    expect(correct(payslips, less, 0)).toMatchObject({ netMinor: 3_243_00, arrearsOutMinor: 0 });
  });
});

describe('a correction for someone who also owes for other periods', () => {
  // October could collect 124.77 of the 200.00 that was owed, and nothing for life cover. With
  // twice the salary, 249.54 was available: the same 124.77, the 60.00, and 64.77 to pay out.
  const oneDay = (annualSalaryMinor: number, arrearsInMinor: number) =>
    calculatePayslip(
      monthly([salaried(annualSalaryMinor, { from: '2026-10-30' })], {
        postTaxBenefits: [item('BENEFIT_LIFE', 60_00)],
        arrearsInMinor,
      }),
    );
  const paid = oneDay(36_000_00, 200_00);

  it('leaves the arrears of those periods alone', () => {
    expect(paid).toMatchObject({ netMinor: 0, arrearsOutMinor: 135_23 });
    const correction = correct([paid], oneDay(72_000_00, 124_77), 60_00);
    expect(correction).toMatchObject({ netMinor: 64_77, arrearsOutMinor: 0 });
    expect(correction.lines.map(({ code }) => code)).not.toContain('ARREARS');
  });

  it('refuses everything that is owed in place of what this period added', () => {
    expect(() => correct([paid], oneDay(72_000_00, 124_77), 135_23)).toThrow(
      /this period left owing/,
    );
  });

  it('refuses a recalculation that starts from anything but what was collected', () => {
    expect(() => correct([paid], oneDay(72_000_00, 200_00), 135_23)).toThrow(/were collected/);
    expect(() => correct([paid], oneDay(72_000_00, 0), 60_00)).toThrow(/were collected/);
    expect(() => correct([], oneDay(72_000_00, 1))).toThrow(/were collected/);
  });
});
