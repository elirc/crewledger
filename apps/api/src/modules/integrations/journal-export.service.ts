import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { idSchema } from '@crewledger/contracts';
import { addDays, daysBetween, type Day } from '@crewledger/dates';
import { AppError } from '../../platform/problem';
import { close, exportCsv, exportFixed } from './legacy/journal-exporter';

export type JournalFormat = 'fixed' | 'csv';

export interface JournalFile {
  name: string;
  text: string;
  entryCount: number;
  /** The sum of the debits, which is also the sum of the credits. */
  totalMinor: number;
}

interface ExporterResult {
  name: string;
  text: string;
  count: number;
  debit: number;
}

/** The only way into the exporter that came from the old payroll tool. See legacy/README.md. */
@Injectable()
export class JournalExportService implements OnApplicationShutdown {
  /**
   * The journal of one company for the days in [from, to).
   *
   * This does not check who is asking. The caller has to, with the same care as for a payslip,
   * because a total can be the pay of one person.
   *
   * It only reads. Whoever delivers the file records that in `exported_at`.
   */
  async export(
    companyId: string,
    period: { from: Day; to: Day },
    format: JournalFormat,
  ): Promise<JournalFile> {
    // The exporter does not check what it is given, so nothing unchecked may go past here.
    if (!idSchema.safeParse(companyId).success) throw new RangeError('not a company ID');
    if (daysBetween(period.from, period.to) <= 0) {
      throw AppError.invalid('journal_period_empty', 'The period has to end after it starts');
    }
    // The exporter includes the last day, the rest of our code does not.
    const options = { company: companyId, from: period.from, to: addDays(period.to, -1) };
    const exporter = format === 'csv' ? exportCsv : exportFixed;

    const file = await new Promise<ExporterResult>((resolve, reject) => {
      const refused = exporter(options, (error: Error | null, result: ExporterResult) =>
        error ? reject(explain(error.message) ?? error) : resolve(result),
      );
      // It returns some refusals and never calls back for them.
      if (refused?.ok === false) reject(explain(refused.reason) ?? new Error(refused.reason));
    });
    return { name: file.name, text: file.text, entryCount: file.count, totalMinor: file.debit };
  }

  async onApplicationShutdown() {
    await new Promise<void>((resolve) => close(() => resolve()));
  }
}

function explain(reason: string): AppError | undefined {
  if (reason === 'CROSSES_YEAR') {
    return AppError.invalid(
      'journal_period_crosses_year',
      'A fixed-width file covers days of one calendar year. Export each year on its own',
    );
  }
  if (reason === 'UNBALANCED') {
    return AppError.invalid(
      'journal_unbalanced',
      'The debits and credits of this period are not equal, so no file was made',
    );
  }
  return undefined;
}
