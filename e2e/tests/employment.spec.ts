import { expect, test } from '@playwright/test';
import { accounts, signIn } from './accounts';

/** Far enough ahead that nobody who starts then shows up in the lists and pictures of today. */
const dayFromNow = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const asShown = (day: string) =>
  new Date(day).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

test('someone is hired, gets another job, and stays after all', async ({ page }) => {
  // An address can never be used again, so every run on the same database needs another one.
  const email = `rowan.${Date.now().toString(36)}@fernhill.example`;
  await page.goto('/people');
  await signIn(page, accounts.hrPartner);
  await page.getByRole('link', { name: 'Hire someone' }).click();
  await page.getByLabel('First name').fill('Rowan');
  await page.getByLabel('Last name').fill('Pike');
  await page.getByLabel('Work email', { exact: true }).fill(email);
  await page.getByLabel('First day').fill(dayFromNow(40));
  // It is inside Operations, so its name is indented.
  await page.getByLabel('Department').selectOption('\u2003Delivery');
  await page.getByLabel('Position').selectOption('Driver');
  await page.getByRole('searchbox').fill('osei');
  await page.getByRole('radio', { name: 'Dele Osei, Delivery lead' }).check();
  await page.getByLabel('Pay for a year in USD').fill('36,000');
  await page.getByRole('button', { name: 'Hire' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Rowan Pike' })).toBeVisible();
  await expect(page.getByText('Starting soon')).toBeVisible();
  await expect(page.getByText('$36,000.00 a year')).toBeVisible();

  await page.getByRole('link', { name: 'Job', exact: true }).click();
  await page.getByRole('button', { name: 'Change job' }).click();
  await page.getByLabel('First day').fill(dayFromNow(70));
  await page.getByLabel('Position').selectOption('Delivery lead');
  await page.getByRole('button', { name: 'Change', exact: true }).click();
  const rows = page.getByRole('table', { name: 'Job history' }).getByRole('row');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(1)).toContainText('Delivery lead');
  await expect(rows.nth(2).getByRole('cell').first()).toHaveText(asShown(dayFromNow(69)));

  await page.getByRole('button', { name: 'End employment' }).click();
  await expect(page.getByLabel('Last day worked')).toBeFocused();
  await page.getByLabel('Last day worked').fill(dayFromNow(90));
  await page.getByLabel('Reason').selectOption('Something else');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'End employment' }).click();
  await expect(dialog).toHaveCount(0);
  // The button that opened the dialog is gone.
  await expect(page.getByRole('main')).toBeFocused();
  await expect(rows.nth(1).getByRole('cell').first()).toHaveText(asShown(dayFromNow(90)));

  await page.getByRole('button', { name: 'Take back the last day' }).click();
  await dialog.getByRole('button', { name: 'Take it back' }).click();
  await expect(page.getByRole('button', { name: 'End employment' })).toBeVisible();
  await expect(rows.nth(1).getByRole('cell').first()).toHaveText('No end');
});

test('a manager cannot leave before the team has another one', async ({ page }) => {
  await page.goto('/people?q=brook');
  await signIn(page, accounts.hrPartner);
  await page.getByRole('link', { name: 'Hana Brook' }).click();
  await page.getByRole('button', { name: 'End employment' }).click();
  await page.getByLabel('Last day worked').fill(dayFromNow(30));
  await page.getByLabel('Reason').selectOption('Resigned');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'End employment' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Someone still reports to Hana');
  await dialog.getByRole('link', { name: 'Petra Vance' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Petra Vance' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Managers over time' })).toBeVisible();
  await expect(dialog).toHaveCount(0);
});
