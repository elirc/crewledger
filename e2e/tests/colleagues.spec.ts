import { expect, test } from '@playwright/test';
import { accounts, signIn } from './accounts';

test('someone signs in and finds a colleague', async ({ page }) => {
  await page.goto('/people');
  await expect(page).toHaveURL('/sign-in?next=%2Fpeople');
  await signIn(page, accounts.employee);
  await expect(page).toHaveURL('/people');

  const names = page.getByRole('table', { name: 'People' }).getByRole('rowheader');
  await expect(names).toHaveCount(11);
  const search = page.getByLabel('Name, number or email');
  await search.fill('amado');
  await search.press('Enter');
  await expect(names).toHaveText(['Luis Amado']);
  await expect(search).toBeFocused();

  await page.getByRole('link', { name: 'Luis Amado' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Luis Amado' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'luis.amado@fernhill.example' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Hana Brook' })).toBeVisible();

  await page.goBack();
  await expect(search).toHaveValue('amado');
  await expect(names).toHaveText(['Luis Amado']);
});

test('an employee sees their own private details, and not those of a colleague', async ({
  page,
}) => {
  await page.goto('/people?q=vance');
  await signIn(page, accounts.employee);
  await page.getByRole('link', { name: 'Petra Vance' }).click();
  await expect(page.getByRole('heading', { name: 'Private details' })).toBeVisible();
  await expect(page.getByText('4 Test Lane, Fernhill')).toBeVisible();

  await page.goto('/people?q=amado');
  const answer = page.waitForResponse(/\/api\/app\/employees\/[^/?]+$/);
  await page.getByRole('link', { name: 'Luis Amado' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Luis Amado' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Private details' })).toHaveCount(0);
  // Hiding it on the page is not enough. It must not leave the server.
  const sent = await (await answer).text();
  expect(sent).toContain('luis.amado@fernhill.example');
  expect(sent).not.toMatch(/Test Lane|FAKE-ID|@home\.example|555 0/);
});
