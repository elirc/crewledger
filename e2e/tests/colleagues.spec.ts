import { expect, test } from '@playwright/test';
import { accounts, signIn } from './accounts';

test('someone signs in and finds a colleague', async ({ page }) => {
  await page.goto('/people');
  await expect(page).toHaveURL('/sign-in?next=%2Fpeople');
  await signIn(page, accounts.employee);
  await expect(page).toHaveURL('/people');

  const names = page.getByRole('table', { name: 'People' }).getByRole('rowheader');
  await expect(names.filter({ hasText: 'Hana Brook' })).toBeVisible();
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

  const answers: Promise<string>[] = [];
  page.on('requestfinished', (request) => {
    if (!request.url().includes('/api/app/')) return;
    answers.push(request.response().then((response) => response!.text()));
  });
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'People' })
    .click();
  const profile = page.waitForResponse(/\/api\/app\/employees\/[^/?]+$/);
  await page.getByRole('link', { name: 'Luis Amado' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Luis Amado' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Private details' })).toHaveCount(0);
  // Hiding it on the page is not enough. It must not leave the server.
  await (await profile).finished();
  const sent = await Promise.all(answers);
  // The list and the profile.
  expect(sent.filter((body) => body.includes('luis.amado@fernhill.example'))).toHaveLength(2);
  for (const body of sent) {
    expect(body).not.toContain('"private":');
    expect(body).not.toMatch(/Test Lane|FAKE-ID|@home\.example|555 0/);
  }
});
