import { expect, type Page } from '@playwright/test';

const DAY = 86_400_000;
const asDay = (moment: number) => new Date(moment).toISOString().slice(0, 10);

/** The Monday of a week after this one. */
export function mondayIn(weeks: number): string {
  const now = Date.now();
  const sinceMonday = (new Date(now).getUTCDay() + 6) % 7;
  return asDay(now + (weeks * 7 - sinceMonday) * DAY);
}

/** `2026-10-05` as `5 Oct 2026`. */
export const asShown = (day: string) =>
  new Date(day).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

export const daysAfter = (day: string, days: number) => asDay(Date.parse(day) + days * DAY);

/**
 * Asks for two days of leave without the page for it, for whoever is signed in. Returns what the
 * approvers read. Reject or cancel it at the end, or the same days are taken in the next run.
 */
export async function askForLeave(page: Page, from: string): Promise<string> {
  const { items } = await (await page.request.get('/api/app/leave-types')).json();
  const annual = items.find((type: { code: string }) => type.code === 'annual');
  const answer = await page.request.post('/api/app/leave-requests', {
    data: { typeId: annual.id, from, to: daysAfter(from, 2), note: 'Moving house' },
  });
  expect(answer.ok(), await answer.text()).toBe(true);
  return `Time off for Petra Vance, ${asShown(from)} to ${asShown(daysAfter(from, 1))}`;
}
