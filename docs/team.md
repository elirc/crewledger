# Team

These engineers are fictional and simulated by AI agents. See the note in the
[README](../README.md#about-the-team).

| Engineer | Level | Owns |
| --- | --- | --- |
| Ingrid Solheim | Staff | Platform, `packages/*`, Companies, CI, local environment |
| Rafael Duarte | Senior | Payroll, `packages/payroll-calc`, `packages/money` |
| Noor Haidari | Senior | Identity, Approvals, `packages/permissions` |
| Callum Reyes | Senior | Web shell, design system, end-to-end tests |
| Priyanka Shah | Senior | Reporting, Public API, rate limiting |
| Mei Zhao | Mid | Employee records, Org structure |
| Tobias Kramer | Mid | Time and attendance |
| Ada Nwosu | Mid | Time off, holiday calendars |
| Oskar Lind | Mid | Benefits, Integrations |
| Jonah Weiss | Junior | Lifecycle, Notifications, Audit |

Owners build their domain's screens as well as its API. Callum reviews shared UI.

## How reviews are assigned

- The owner of a touched domain reviews the change. If the owner wrote it, someone from a
  neighbouring domain reviews it.
- Changes to migrations, access rules, pay or bank data also need a senior or staff review.
- Jonah's PRs are reviewed by a senior engineer, who explains the reasoning as well as the fix.

## Ownership in GitHub

`CODEOWNERS` only accepts real accounts that can write to the repository. Its entries
therefore point at the repository owner, with the responsible engineer named in a comment
beside each path. We do not use made-up `@handles`, because they could belong to real people.
