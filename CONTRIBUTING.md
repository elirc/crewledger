# Contributing

## Set up

You need Node 22, pnpm 10 (`corepack enable`) and Docker.

```sh
cp .env.example .env
docker compose up -d postgres redis mailpit
pnpm install
pnpm db:generate && pnpm build
pnpm db:deploy && pnpm seed
pnpm dev
```

Open http://localhost:5180 and sign in. The seed has an account for every role, all with the
password `crewledger-demo`:

| Address | Can |
| --- | --- |
| `petra.vance@fernhill.example` | What every employee can |
| `hana.brook@fernhill.example` | The same, and is a manager |
| `sol.marchetti@fernhill.example` | Look after Operations as an HR partner |
| `greta.holm@fernhill.example` | Run payroll |
| `ines.duval@fernhill.example` | Set up the company |
| `support@crewledger.example` | Look after the platform, outside every company |

Mail that the system sends shows up on http://localhost:8031.
To run everything in containers instead: `docker compose up --build`.

| Command | What it does |
| --- | --- |
| `pnpm test` | Unit and web tests. Needs nothing running |
| `pnpm test:integration` | API tests against real PostgreSQL and Redis. Creates its own databases |
| `pnpm test:e2e` | Playwright in Chromium against `docker compose up -d --build`. Run `pnpm --filter @crewledger/e2e exec playwright install chromium` once before |
| `pnpm lint`, `pnpm typecheck`, `pnpm format` | What CI checks |
| `pnpm db:migrate --name add_thing` | Creates a migration after a schema change |

Integration tests for one file: `pnpm test:integration access`.

The `compose` job of every pull request keeps pictures of all pages for a week, at 1280 and 360
pixels, as `screenshots`. Look at them when you change something people see, and add your new
page to `e2e/tests/pages.spec.ts`.

## Branches and commits

- Branch from `develop`: `feat/CL-123-short-description`. Also `fix/`, `chore/`, `docs/`, `test/`.
- Keep a branch short-lived, two days at most. Split the work, or hide it behind a flag.
- [Conventional commits](https://www.conventionalcommits.org): `feat(leave): add carry-over`.
  The scope is the domain folder. The body says **why** when the subject does not.
- Rebase on `develop`, never merge `develop` into your branch. Never force-push `develop` or
  `main`.
- `main` holds releases. A pull request from `develop` to `main` needs an approving review.
- Pull requests are merged with rebase, so every commit has to make sense alone.

## Pull requests

Small ones. Under 400 changed lines, not counting generated files, is a good target.
Fill in the template. A reviewer should not have to guess how you tested it.

**Authors** answer every comment, either with a change or with a reason. The person who
wrote the comment decides whether it is resolved.

**Reviewers** look at these, in this order:

1. Can this pay someone wrong, or show someone data they should not see?
2. Is it correct at the edges: the first and last day, zero, two requests at once, a retry?
3. Is it in the right module, and does it use what we already have?
4. Do the tests check behaviour that matters? Would they fail if the code were wrong?
5. Can the next person read it?

Say which comments block the merge and which are suggestions. See [team](docs/team.md) for
who reviews what.

## Definition of done

- The behaviour in the ticket works in the running app, not only in tests.
- New routes check permissions through `AccessService`, and a test signs in as someone who
  must **not** get in, including someone from another company.
- Errors have a stable `code`. The web app shows a message a person can act on.
- Migrations follow [ADR 8](docs/adr/0008-migrations.md), and the PR says how to undo them.
- Documentation that is now wrong is fixed in the same PR.
- CI is green, and someone else has reviewed it and is satisfied.

## Money

- Whole minor units in `amountMinor`, whole basis points for rates, whole minutes for time.
  See [ADR 4](docs/adr/0004-money.md).
- Arithmetic goes through `packages/money`. Multiply first, divide once, round once.
- No `/ 100`, `* 0.05`, `toFixed` or `parseFloat` on an amount. Format at the edge only.
- When you split an amount, check that the parts add up to it.
- Tests for pay use the examples in the
  [payroll specification](docs/payroll/specification.md#worked-examples), or numbers worked
  out by hand. Do not copy the number that the code printed.

## Sensitive data

Pay, bank accounts, national IDs, birth dates, home addresses and reasons for leave.

- **In code:** ask for the narrowest permission. Leave a field out when the caller may not
  see it, instead of sending `null` or hiding it in the web app.
- **In logs, errors, URLs and job payloads:** never. Log IDs. Do not log a whole record or a
  request body, because someone will add a sensitive field to it later.
- **In tests and seeds:** invented people only. National IDs look like `FAKE-ID-00000000` and
  bank accounts like `TEST-00000000`. Never copy anything from a real system.
- **In pull requests and issues:** no screenshots or logs with a real person's data.

If you find sensitive data where it should not be, tell the owner of that domain straight
away, before you fix it.

## Dates

- Calendar days are `YYYY-MM-DD` strings from `packages/dates`. Moments are timestamps.
- Ranges include the first day and not the last.
- Ask the actor for `today`, or `Clock` for now. Do not call `new Date()` in a service.
