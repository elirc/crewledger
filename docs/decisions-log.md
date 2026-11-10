# Decisions log

Smaller calls that did not need an [ADR](adr/README.md). Newest last. If one turns out
to be wrong, add a new entry and leave the old one in place.

| # | Decision | Why |
| --- | --- | --- |
| D1 | Pin TypeScript to 5.9.3 | ts-jest and typescript-eslint reject TypeScript 7 |
| D2 | Pin `prisma` and `@prisma/client` to 7.10.1 | The newest CLI and client are on different majors, so the default install does not match |
| D3 | NestJS 11 instead of 12, React Router 7 instead of 8 | NestJS 12 ships only ES modules, which Jest supports behind an experimental flag. React Router 8 needs a newer Node |
| D4 | Rebase merges only | Squashing on GitHub replaces the commit author with the account that opened the PR, and `git blame` would lose the engineer |
| D5 | Commit author dates follow the simulated sprint calendar | `git log` and `git blame` then read as a project with history. GitHub's own timestamps stay real |
| D6 | CI proves that Compose works from a clean clone, on every PR | The build machine has no Docker. GitHub's runners do |
| D7 | Non-default local ports | 5432, 6379 and 3000 are usually taken on a developer's machine |
| D8 | No fake `@handles` in `CODEOWNERS` | They would be invalid, or would point at real strangers |
| D9 | The team merges into `develop`. `main` holds releases, and always needs a PR, one approving review and passing CI | Every PR is opened from one GitHub account, and GitHub does not let an account approve its own PR. `develop` needs a PR and passing CI, and each PR still gets a written review from a different engineer. The repository owner approves releases to `main` |
| D10 | One currency per company, two decimal places | Mixed currencies inside a payroll run add a lot of rules and teach little |
| D11 | Workspace tooling is carried over from an earlier project of ours | It already pins versions that work together |
| D12 | No exception for documents about pay when someone left from a department that is archived now and has no HR partner. The person can open them, and so can someone who may read both documents and pay for the whole company | A rule that opens them for one more role would also open them by accident. One person with both the company admin and the payroll admin role is enough, and a company can arrange that when it needs it |
| D13 | `document.read` is enough to open the copy of an ID card, although it shows the whole national ID that HR partners and company admins do not see anywhere else | Asking for `employee.read_national_id` too would leave nobody to do the check: for other people, only payroll admins have that, and they cannot open documents. In a department without an HR partner, a company admin does it. Every time one is opened is in the audit log, as long as it is filed as an ID card. When someone files it as something else, that is in the log as `document.corrected`, with what it was before |
