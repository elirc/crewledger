import { expect, test } from '@playwright/test';
import { accounts, signIn } from './accounts';

/** Where Mailpit shows what it caught. */
const mailpit = process.env.MAILPIT_ORIGIN ?? 'http://localhost:8031';
const manager = 'hana.brook@fernhill.example';

/** A Tuesday that is far enough away, so that the days are free and nobody is busy with them. */
function tuesdayInWeeks(weeks: number) {
  const day = new Date();
  day.setUTCDate(day.getUTCDate() + weeks * 7 + ((9 - day.getUTCDay()) % 7));
  return day.toISOString().slice(0, 10);
}

test('a manager gets an email when someone asks for time off', async ({ page, request }) => {
  await page.goto('/people');
  await signIn(page, accounts.employee);
  await expect(page).toHaveURL('/people');

  const from = tuesdayInWeeks(6);
  const to = new Date(Date.parse(from) + 86_400_000).toISOString().slice(0, 10);
  const { items } = await (await page.request.get('/api/app/leave-types')).json();
  // It may go below zero, so it does not matter how much Petra has left.
  const unpaid = items.find((type: { code: string }) => type.code === 'unpaid');
  const note = 'Moving to another flat';
  const asked = await page.request.post('/api/app/leave-requests', {
    data: { typeId: unpaid.id, from, to, note },
  });
  expect(asked.ok(), await asked.text()).toBe(true);
  const { id } = await asked.json();

  // Through the outbox, the worker, two queues and SMTP.
  const subject = `To decide: Time off for Petra Vance, ${from} to ${from}`;
  const query = `to:"${manager}" subject:"${subject}"`;
  let found: { ID: string }[] = [];
  await expect(async () => {
    const answer = await request.get(`${mailpit}/api/v1/search`, { params: { query } });
    found = (await answer.json()).messages;
    expect(found).toHaveLength(1);
  }).toPass({ timeout: 30_000 });
  const email = await (await request.get(`${mailpit}/api/v1/message/${found[0]!.ID}`)).json();
  expect(email.Subject).toBe(subject);
  expect(email.From.Address).toBe('no-reply@crewledger.example');
  expect(email.Text).toContain('/approvals');
  // The manager can read the reason in the app. Neither it nor the kind belongs in an inbox.
  expect(JSON.stringify(email)).not.toContain(note);
  expect(JSON.stringify(email)).not.toMatch(/unpaid/i);

  // Otherwise the days are taken in the next run.
  const cancelled = await page.request.post(`/api/app/leave-requests/${id}/cancel`);
  expect(cancelled.ok(), await cancelled.text()).toBe(true);
});
