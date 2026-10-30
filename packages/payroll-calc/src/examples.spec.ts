import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Day } from '@crewledger/dates';
import { calculateCorrection, calculatePayslip, type Frequency, type LevyCategory } from '.';
import { hourly, item, monthly, salaried } from './fixtures';

interface Amount {
  code: string;
  amount: number;
}

interface Example {
  title: string;
  input: {
    frequency: Frequency;
    period: { start: Day; end: Day };
    category: LevyCategory;
    pensionBps: number;
    segments: {
      from: Day;
      to: Day;
      annualSalary?: number;
      unpaidDays?: number;
      hourlyRate?: number;
      regularMinutes?: number;
      overtimeMinutes?: number;
      restDayMinutes?: number;
    }[];
    oneOffs?: Amount[];
    preTax?: Amount[];
    postTax?: Amount[];
  };
  expected: {
    gross: number;
    taxable: number;
    net: number;
    arrearsOut: number;
    lines: (Amount & { kind: string })[];
  };
}

const document = (name: string) =>
  readFileSync(join(__dirname, '../../../docs/payroll', name), 'utf8');
const examples = JSON.parse(document('worked-examples.json')) as Example[];
const specification = document('specification.md');

function toInput({ input }: Example) {
  const items = (list: Amount[] = []) => list.map(({ code, amount }) => item(code, amount));
  return monthly(
    input.segments.map(({ from, to, annualSalary, unpaidDays = 0, ...time }) => {
      const { hourlyRate = 0, regularMinutes = 0, overtimeMinutes = 0, restDayMinutes = 0 } = time;
      // The examples only list extra minutes for people who are eligible.
      const shared = { from, to, overtimeEligible: true, overtimeMinutes, restDayMinutes };
      return annualSalary === undefined
        ? hourly(hourlyRate, { ...shared, regularMinutes })
        : salaried(annualSalary, { ...shared, unpaidDays });
    }),
    {
      frequency: input.frequency,
      period: { from: input.period.start, to: input.period.end },
      levyCategory: input.category,
      pensionRateBps: input.pensionBps,
      oneOffs: items(input.oneOffs),
      preTaxBenefits: items(input.preTax),
      postTaxBenefits: items(input.postTax),
    },
  );
}

/** Rows of a table in the specification: the first cell, then the amounts in minor units. */
function rows(text: string): (string | number)[][] {
  return [...text.matchAll(/^\|(.+)\|$/gm)]
    .map(([, cells]) => cells!.split('|').map((cell) => cell.replace(/[*`]/g, '').trim()))
    .filter(([, first]) => /^-?[\d,]+\.\d\d$/.test(first ?? ''))
    .map(([name, ...cells]) => [name!, ...cells.map((cell) => Number(cell.replace(/[,.]/g, '')))]);
}

const section = (heading: string) => {
  const [, text] = specification.split(`\n${heading}\n`);
  if (text === undefined) throw new Error(`the specification has no heading "${heading}"`);
  return text.split(/^#/m)[0]!;
};

describe('the worked examples', () => {
  it.each(examples)('calculates: $title', (example) => {
    const { gross, taxable, net, arrearsOut, lines } = example.expected;
    expect(calculatePayslip(toInput(example))).toEqual({
      grossMinor: gross,
      taxableMinor: taxable,
      netMinor: net,
      arrearsInMinor: 0,
      arrearsOutMinor: arrearsOut,
      lines: lines.map(({ kind, code, amount }) => ({ kind, code, amountMinor: amount })),
    });
  });

  it('are all in the specification, and no others', () => {
    const titles = [...specification.matchAll(/^### Example \d+: (.+)$/gm)].map(
      ([, title]) => title,
    );
    expect(titles).toEqual(examples.map(({ title }) => title));
  });

  it.each(examples)('has the same numbers in the specification: $title', (example) => {
    const { gross, net, arrearsOut, lines } = example.expected;
    const of = (kind: string, sign: 1 | -1) =>
      lines.filter((line) => line.kind === kind).map(({ code, amount }) => [code, sign * amount]);
    const heading = `### Example ${examples.indexOf(example) + 1}: ${example.title}`;

    expect(rows(section(heading))).toEqual([
      ...of('earning', 1),
      ['Gross', gross],
      ...of('deduction', -1),
      ['Net', net],
      ...of('employer', 1),
      ...(arrearsOut === 0 ? [] : [['Carried forward as arrears', arrearsOut]]),
    ]);
  });
});

it('calculates the correction in the specification', () => {
  const paid = calculatePayslip(monthly([salaried(54_000_00)]));
  const shouldBe = calculatePayslip(monthly([salaried(57_000_00)]));
  const correction = calculateCorrection(
    { regular: paid, corrections: [], arrearsOwedMinor: 0 },
    shouldBe,
  );

  const columns = [paid, shouldBe, correction];
  const codes = ['SALARY', 'PENSION', 'SOLIDARITY', 'INCOME_LEVY'];
  expect(rows(section('## Corrections'))).toEqual([
    ...codes.map((code) => [
      code,
      ...columns.map(({ lines }) => lines.find((line) => line.code === code)?.amountMinor),
    ]),
    ['Net', ...columns.map(({ netMinor }) => netMinor)],
  ]);
});
