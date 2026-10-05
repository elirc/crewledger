const day = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  // A calendar day has no time zone. Midnight UTC is already the day before in Chicago.
  timeZone: 'UTC',
});

/** `2026-10-05` as `5 Oct 2026`, which nobody can read as the tenth of May. */
export function formatDay(value: string): string {
  return day.format(new Date(`${value}T00:00:00Z`));
}

/**
 * The API gives the first day that something is over. People expect the last day that it still
 * is, so convert here and nowhere else. See ADR 3.
 */
export function lastDay(end: string): string {
  return new Date(Date.parse(`${end}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}
