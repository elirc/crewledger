import { expect, test, type Page } from '@playwright/test';
import { accounts, signedInAs } from './accounts';
import { askForLeave, daysAfter, mondayIn } from './leave';

const reject = async (page: Page, summary: string, why: string) => {
  await page.getByRole('button', { name: `Reject: ${summary}` }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Why you reject it')).toBeFocused();
  await dialog.getByLabel('Why you reject it').fill(why);
  await dialog.getByRole('button', { name: 'Reject' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('link', { name: summary })).toHaveCount(0);
};

test('a manager says no, and the person reads why', async ({ browser }) => {
  const petra = await signedInAs(browser, accounts.employee);
  const summary = await askForLeave(petra, mondayIn(3));

  const hana = await signedInAs(browser, accounts.manager);
  await hana.goto('/');
  const nav = hana.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: /Approvals \d+ waiting for you/ }).click();
  await expect(hana.getByRole('link', { name: summary })).toBeVisible();
  await hana.getByRole('button', { name: `Reject: ${summary}` }).click();
  const dialog = hana.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Reject' }).click();
  await expect(dialog.getByText('Say why you reject it')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await reject(hana, summary, 'Two others are away');
  await expect(hana.getByRole('main')).toBeFocused();

  await petra.goto('/approvals/sent');
  // The newest one is on top.
  const row = petra.getByRole('row').nth(1);
  await expect(row.getByRole('link', { name: summary })).toBeVisible();
  await expect(row).toContainText('Rejected by Hana Brook');
  await expect(row).toContainText('Two others are away');
});

test('a stand-in decides while the manager is away', async ({ browser }) => {
  const hana = await signedInAs(browser, accounts.manager);
  await hana.goto('/approvals/stand-ins');
  await hana.getByRole('button', { name: 'Add a stand-in' }).click();
  await hana.getByRole('searchbox').fill('osei');
  await hana.getByRole('radio', { name: 'Dele Osei, Delivery lead' }).check();
  const today = await hana.getByLabel('First day').inputValue();
  await hana.getByLabel('Last day').fill(daysAfter(today, 1));
  await hana.getByRole('dialog').getByRole('button', { name: 'Add' }).click();
  const end = hana.getByRole('button', { name: 'End it for Dele Osei' });
  await expect(end).toHaveCount(1);

  const petra = await signedInAs(browser, accounts.employee);
  const summary = await askForLeave(petra, mondayIn(4));
  const dele = await signedInAs(browser, accounts.otherLead);
  await dele.goto('/approvals');
  const row = dele.getByRole('row').filter({ hasText: summary });
  await expect(row).toContainText('for Hana Brook');
  await reject(dele, summary, 'Ask again when Hana is back');

  await end.click();
  await hana.getByRole('dialog').getByRole('button', { name: 'End it' }).click();
  await expect(end).toHaveCount(0);
  await hana.getByRole('link', { name: 'Done', exact: true }).click();
  await expect(hana.getByRole('row').nth(1)).toContainText('Rejected by Dele Osei for Hana Brook');
  // She sees that it was decided, and what was said is between the two others.
  await expect(hana.getByText('Ask again when Hana is back')).toHaveCount(0);
});
