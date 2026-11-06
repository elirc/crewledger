# Payroll specification

**The rules here are invented.** They are called the Common Payroll Scheme and describe no
real country's tax law. Do not "correct" them to match one. They apply to periods that start
on or after 1 January 2020.

The examples at the end are also data, in [worked-examples.json](worked-examples.json).
The tests of `packages/payroll-calc` run every one of them. If you change a rule, change
the rule here, the example and the code in one pull request.

## Words

| Word | Meaning |
| --- | --- |
| Period | The days a payslip covers, `[start, end)`. Monthly or fortnightly |
| `P` | Periods per year: 12 for monthly, 26 for fortnightly |
| Working day | Monday to Friday. Public holidays count, because they are paid |
| Pay details | Levy category and pension rate. They have dates, like pay. The ones in force on the last employed day of the period apply to all of it |
| `N` | Working days in the whole period |
| Segment | A stretch of the period in which pay does not change |
| Line | One earning, deduction or employer cost on a payslip |

## Rounding

- All arithmetic uses whole minor units, basis points and minutes.
- A line is calculated in one go, multiplying first and dividing once.
- The result is rounded to the nearest minor unit, and exactly half goes **away from zero**.
- Totals add up rounded lines. Nothing is rounded twice.

## Step 1: Split the period

Cut the period wherever employment starts or ends, or the pay changes. Each piece is a
segment, with one rate. Two compensation records in a row with the same pay type, rate and
overtime eligibility are one segment, because every segment is rounded. A day belongs to the
segment that contains it under the [half-open rule](../data-model.md#effective-dating).

## Step 2: Earnings

For each segment:

| Line | Who | Amount |
| --- | --- | --- |
| `SALARY` | Salaried | `annual salary × working days in segment ÷ (P × N)` |
| `UNPAID_LEAVE` | Salaried | `−annual salary × unpaid working days ÷ (P × N)` |
| `HOURS` | Hourly | `hourly rate × regular minutes ÷ 60` |
| `PAID_LEAVE` | Hourly | `hourly rate × approved paid leave minutes ÷ 60` |
| `HOLIDAY` | Hourly | `hourly rate × weekly minutes ÷ 5 ÷ 60`, for each public holiday on a working day |
| `OVERTIME` | Eligible | `hourly rate × overtime minutes ÷ 60 × 1.5` |
| `REST_DAY` | Eligible | `hourly rate × rest-day minutes ÷ 60 × 2` |

- For salaried people, the hourly rate is `annual salary ÷ 2080`. It is not rounded on the
  way: put it into the formula as a fraction.
- Salaried people get their salary on paid leave and public holidays, so they have no line for it.
- Each holiday is a line of its own, at the rate and the weekly minutes of that day.
- Someone who is not eligible for overtime still has extra minutes on the timesheet. For
  hourly people they count as `HOURS`, at the plain rate. For salaried people they are not paid.
- Only **approved** time and leave count. Anything approved before the run itself is
  approved makes the preview stale. Anything later is paid by a correction.
- One-off earnings such as `BONUS` are added as they are. They are taxable and not pensionable.

**Gross** is the sum of the earning lines.

### Overtime and rest days

A timesheet says how long someone worked on each day. Before payroll gets it, every week is divided
into regular, overtime and rest-day minutes. Each minute is in exactly one of them.

1. Work that was entered and approved as rest-day work is rest-day minutes. It is never overtime,
   and it does not count towards the threshold in the next rule.
2. The other work is added up from the first day of the week on. What goes beyond the weekly
   threshold is overtime, and belongs to the day on which it was worked. The threshold is 2,400
   minutes, unless the company chose another one.
3. A company can choose a daily minimum. Overtime of less than that on a day is regular minutes.
   From the minimum on, all of it is overtime. Without a choice, every minute counts. For salaried
   people regular minutes are part of the salary, so overtime below the minimum is not paid.

- Only work counts towards the threshold. Leave and public holidays do not.
- The week is the one of the timesheet, and the rules are the ones that hold on its first day.
- A week can be shorter than seven days, when the company has changed the day on which its weeks
  start. It is a week of its own, with the whole threshold.
- A week that crosses the edge of a period is divided as a whole. After that, each day belongs to
  the period and the segment that contain it.

**Example.** Someone works 8 hours a day from Monday 26 October to Friday 30 October, 2 hours on
Saturday and 1 hour on Sunday 1 November, all as normal work. The 40 hours are full on Friday. October
gets 2,400 regular and 120 overtime minutes, and November gets 60 overtime minutes.

## Step 3: Deductions

Deductions are taken in this order. Each takes at most the pay that is left, so net pay is
never below zero.

| # | Line | Amount | If there is not enough pay |
| --- | --- | --- | --- |
| 1 | `PENSION` | `pensionable pay × chosen rate`. Pensionable pay leaves out one-offs and stops at 90,000 a year | Reduced |
| 2 | `SOLIDARITY` | `3.5% × gross`, on at most 72,000 a year | Reduced |
| 3 | Pre-tax benefits | Fixed amount per period | The rest becomes arrears |
| 4 | `INCOME_LEVY` | See below | Reduced |
| 5 | `ARREARS` | What earlier periods could not take | The rest stays in arrears |
| 6 | Post-tax benefits | Fixed amount per period | The rest becomes arrears |

A yearly ceiling is divided by `P` and rounded. The pension rate is chosen by the employee,
from 0% to 15%, and starts at 5%.

If gross is below zero, net is zero and the missing amount becomes arrears.

### Income levy

`taxable = gross − pension − pre-tax benefits`

Work out the levy on a full year of the same pay, then take one period's share. This is
done as one calculation with one rounding:

`levy = levy on (taxable × P) ÷ P`

| Yearly taxable pay | Category A | Category B | Category C |
| --- | --- | --- | --- |
| First band | 0% up to 12,000 | 0% up to 15,000 | none |
| Up to 42,000 | 18% | 18% | 18% from the first unit |
| Up to 96,000 | 29% | 29% | 29% |
| Above 96,000 | 38% | 38% | 38% |

A is the standard category. B is for people who support someone else. C is for a second job.
Each period stands alone. There is no yearly reconciliation.

## Step 4: Employer costs

These are not taken from the employee. They appear on the payslip and in payroll cost.

| Line | Amount |
| --- | --- |
| `EMPLOYER_PENSION` | `pensionable pay × chosen rate`, matched up to 4% |
| `EMPLOYER_SOLIDARITY` | `5.25% × gross`, with no ceiling |

They follow what was earned, so they stay the same when there was not enough pay for the
employee's own line. Gross below zero costs no solidarity.

**Payroll cost** is gross plus employer costs.

## Step 5: Checks before a run can be approved

- On a regular payslip with a gross of zero or more, `net = gross − deductions`. Otherwise net
  is zero.
- On a correction, `net = gross − deductions` always, and net is never below zero. Gross can be
  below zero and still leave something to pay, as with a lower salary in a better levy category.
- Run totals equal the sum of the payslips.
- The bank file total equals the sum of net pay, with one payment per employee.
- Nobody appears twice, and nobody employed in the period is missing without a reason.

## Corrections

A finalised payslip is never changed. When something in a paid period turns out to have
been different, a **correction run** for that period pays the difference. This is the only way to
correct pay. Do not enter it as a one-off earning, because the deductions would be wrong.

1. Calculate the old period again with what is known today.
2. Subtract what was already paid for that period, line by line, including earlier corrections.
3. Issue the differences as payslips of the correction run. One run covers one period.

- The old period's own bands, levy category and pension rate apply, as we know them today.
- `ARREARS` lines are left out of the comparison: what was collected then stays collected.
  If the old period would now carry less forward, only the part that is still owed is
  written off. The rest is paid back, so nothing is recovered twice.
- The new calculation starts from the arrears that the regular payslip collected, not from
  everything that was owed then. Arrears from other periods are left alone.
- A negative total is not taken from anyone's bank account. It becomes arrears.
- A correction gets one `ARREARS` line of its own when net is not simply the sum of the
  differences. It is negative when arrears are paid back, or when a negative total becomes
  arrears, and positive when the difference settles what this period still owes.
- A correction counts when it has lines **or** when it changes the arrears. A benefit that
  should have cost less can lower what is owed without changing a line.

**Example.** The employee in the first worked example turns out to have had a salary of
57,000, not 54,000, for the whole of October.

| Line | Paid | Should be | Difference |
| --- | ---: | ---: | ---: |
| `SALARY` | 4,500.00 | 4,750.00 | 250.00 |
| `PENSION` | 225.00 | 237.50 | 12.50 |
| `SOLIDARITY` | 157.50 | 166.25 | 8.75 |
| `INCOME_LEVY` | 674.75 | 743.63 | 68.88 |
| **Net** | **3,442.75** | **3,602.62** | **159.87** |

## Worked examples

October 2026 has 22 working days. Amounts are in whole units with two decimals.

### Example 1: A full month on salary

Monthly, category A, pension 5%. Salary 54,000.00 for the whole period.

Levy: 4,275.00 × 12 = 51,300 a year. That is 30,000 at 18% and 9,300 at 29%, or 8,097 a year and 674.75 a month.

| Line | Amount |
| --- | ---: |
| `SALARY` | 4,500.00 |
| **Gross** | **4,500.00** |
| `PENSION` | -225.00 |
| `SOLIDARITY` | -157.50 |
| `INCOME_LEVY` | -674.75 |
| **Net** | **3,442.75** |
| `EMPLOYER_PENSION` | 180.00 |
| `EMPLOYER_SOLIDARITY` | 236.25 |

### Example 2: A raise that takes effect mid-period

Monthly, category A, pension 5%. Salary 60,000.00 from 1 October to 14 October, both included. Salary 66,000.00 from 15 October to 31 October, both included.

The new rate applies **from** 15 October. The 14th is the last day at the old rate, so the segments have 10 and 12 working days.

| Line | Amount |
| --- | ---: |
| `SALARY` | 2,272.73 |
| `SALARY` | 3,000.00 |
| **Gross** | **5,272.73** |
| `PENSION` | -263.64 |
| `SOLIDARITY` | -184.55 |
| `INCOME_LEVY` | -887.64 |
| **Net** | **3,936.90** |
| `EMPLOYER_PENSION` | 210.91 |
| `EMPLOYER_SOLIDARITY` | 276.82 |

### Example 3: A joiner in levy category C

Monthly, category C, pension 3%. Salary 31,500.00 from 19 October to 31 October, both included.

Started on Monday 19 October, so 10 of 22 working days. The employer matches the full 3%, because that is below 4%.

| Line | Amount |
| --- | ---: |
| `SALARY` | 1,193.18 |
| **Gross** | **1,193.18** |
| `PENSION` | -35.80 |
| `SOLIDARITY` | -41.76 |
| `INCOME_LEVY` | -208.33 |
| **Net** | **907.29** |
| `EMPLOYER_PENSION` | 35.80 |
| `EMPLOYER_SOLIDARITY` | 62.64 |

### Example 4: Hourly pay with overtime and rest-day work

Fortnightly, 5 October to 18 October, category B, pension 5%. 18.75 an hour for the whole period.

80 hours, 5 hours 45 minutes of overtime and 4 hours on a rest day. Overtime is 18.75 × 5.75 × 1.5 = 161.71875, which rounds to 161.72.

| Line | Amount |
| --- | ---: |
| `HOURS` | 1,500.00 |
| `OVERTIME` | 161.72 |
| `REST_DAY` | 150.00 |
| **Gross** | **1,811.72** |
| `PENSION` | -90.59 |
| `SOLIDARITY` | -63.41 |
| `INCOME_LEVY` | -217.59 |
| **Net** | **1,440.13** |
| `EMPLOYER_PENSION` | 72.47 |
| `EMPLOYER_SOLIDARITY` | 95.12 |

### Example 5: A high earner with a bonus, above both ceilings

Monthly, category A, pension 8%. Salary 132,000.00 for the whole period.

Pensionable pay stops at 90,000 ÷ 12 = 7,500.00. Solidarity stops at 72,000 ÷ 12 = 6,000.00. The bonus is taxed but not pensionable.

| Line | Amount |
| --- | ---: |
| `SALARY` | 11,000.00 |
| `BONUS` | 5,000.00 |
| **Gross** | **16,000.00** |
| `PENSION` | -600.00 |
| `SOLIDARITY` | -210.00 |
| `INCOME_LEVY` | -4,567.00 |
| **Net** | **10,623.00** |
| `EMPLOYER_PENSION` | 300.00 |
| `EMPLOYER_SOLIDARITY` | 840.00 |

### Example 6: Unpaid leave with pre-tax and post-tax benefits

Monthly, category A, pension 5%. Salary 48,000.00 for the whole period, 3 unpaid days.

Unpaid leave is its own negative line, so the payslip shows what happened. Health is taken before the levy, the gym after it.

| Line | Amount |
| --- | ---: |
| `SALARY` | 4,000.00 |
| `UNPAID_LEAVE` | -545.45 |
| **Gross** | **3,454.55** |
| `PENSION` | -172.73 |
| `SOLIDARITY` | -120.91 |
| `BENEFIT_HEALTH` | -145.00 |
| `INCOME_LEVY` | -384.63 |
| `BENEFIT_GYM` | -32.50 |
| **Net** | **2,598.78** |
| `EMPLOYER_PENSION` | 138.18 |
| `EMPLOYER_SOLIDARITY` | 181.36 |

### Example 7: Deductions larger than the pay available

Monthly, category A, pension 5%. Salary 36,000.00 from 30 October to 31 October, both included.

Started on Friday 30 October, so 1 of 22 working days. Taxable pay falls in the 0% band. 34.77 is left for life cover, and the missing 25.23 is carried forward.

| Line | Amount |
| --- | ---: |
| `SALARY` | 136.36 |
| **Gross** | **136.36** |
| `PENSION` | -6.82 |
| `SOLIDARITY` | -4.77 |
| `BENEFIT_HEALTH` | -90.00 |
| `BENEFIT_LIFE` | -34.77 |
| **Net** | **0.00** |
| `EMPLOYER_PENSION` | 5.45 |
| `EMPLOYER_SOLIDARITY` | 7.16 |
| **Carried forward as arrears** | **25.23** |
