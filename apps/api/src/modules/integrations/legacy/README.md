# Journal exporter

`journal-exporter.ts` writes the general ledger journal of one company as a text file that
finance imports into their bookkeeping.

## Where it came from

It is version 3.2 of the exporter in the payroll tool the company used before Crewledger.
Finance has checked its files against their books for years, so we moved it and did not
rewrite it. Only the file extension, the type annotations and the formatting are ours. The
tables `gl_accounts` and `gl_journal_entries` keep the names and columns it expects. We added
`line_no`, which it does not read.

A rewrite is a separate decision. Until then, do not import this file. Use
[`JournalExportService`](../journal-export.service.ts), which checks the input, returns a
promise, and takes a period that does not include its last day, like the rest of our code.

## Rules it follows

- It reads. It never sets `exported_at`. Whoever delivers the file does that, see below.
- If the debits and credits of the period differ, there is no file.
- Entries are sorted by day, account code, and the order they were written in.
- A period without entries gives a file with headers and zero totals.
- Descriptions are printed as they are stored, so they must never name a person. The amounts
  can still be one person's pay, for example in a correction. Treat a file like a payslip.

## Delivering a file

The accounting export will deliver **one batch at a time**, and set `exported_at` on the
entries of that batch. A batch is complete once it is written, so the entries in the file and
the entries that are marked are the same. With a period they might not be: a correction can
post into October between the export and the mark, or after October was delivered.

`JournalExportService` takes a period only. It gets a batch reference, checked like the rest
of its input, together with its first caller.

## Fixed-width format

Every line is 122 characters and ends with CR LF. Text is padded with spaces on the right and
cut when it is too long. Numbers are padded with zeros on the left. Amounts are whole minor
units. A file covers days of one calendar year only.

The service returns a string, and the widths count characters. We do not know which encoding
the old tool wrote. In UTF-8, `Löhne` takes one byte more than it has characters, which moves
the amounts if the import counts bytes. Before the first real delivery, finance should import
a test file that has an account name with an accent.

| Type | Line | Fields after the type, with their width |
| --- | --- | --- |
| `01` | First header | `GLEXPORT` 8, version 4, company ID 36 |
| `02` | Second header | first day 8, last day 8, year 4. Days are `YYYYMMDD`, and the last day is included |
| `03` | Third header | always `00000001ACK` |
| `20` | Entry | line number 6, day 8, account 10, account name 20, description 30, debit 15, credit 15, batch 16 |
| `21` | Entry on the clearing account, `2999` | the same as `20` |
| `99` | Totals | number of entries 6, debit 15, credit 15 |

Nobody fully remembers why the third header line exists. The finance team believes that
their import refuses a file without it. We have not tried, so leave it in.

## CSV format

The same entries for a spreadsheet, without the headers `01` to `03`. The first line has the
column names and the last one has type `99` and the totals. Amounts have two decimals. The
period may cross a year.
