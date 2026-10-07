/**
 * The API gives the first day that something is over. People expect the last day that it still
 * is, so convert here and nowhere else. See ADR 3.
 */
export function lastDay(end: string): string {
  return new Date(Date.parse(`${end}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}
