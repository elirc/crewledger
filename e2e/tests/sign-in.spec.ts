import { expect, test } from '@playwright/test';
import { accounts, signIn } from './accounts';

test('signing out leaves nothing behind for the Back button', async ({ page }) => {
  await page.goto('/people');
  await signIn(page, accounts.employee);
  await expect(page.getByRole('link', { name: 'Luis Amado' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Home' }).click();
  await page.getByRole('button', { name: 'Account of Petra Vance' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.goBack();
  // Only there when the app has gone to the list, and was told that nobody is signed in.
  await expect(page).toHaveURL('/sign-in?next=%2Fpeople');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByText('Luis Amado')).toHaveCount(0);
});

// Compose runs in production mode, where the mock identity provider is always off.
test('says in words that there is no company SSO', async ({ page }) => {
  const alert = page.getByRole('alert');
  await page.goto('/sign-in');
  await page.getByLabel('Work email').fill(accounts.employee);
  await page.getByRole('button', { name: 'Use company SSO' }).click();
  await expect(alert).toHaveText('Company SSO is not available here. Sign in with your password');
  await expect(page.getByLabel('Work email')).toHaveValue(accounts.employee);

  // The same when the browser itself goes to the API, which is how a sign-in comes back.
  await page.goto(`/api/app/auth/sso/start?email=${accounts.employee}`);
  await expect(page).toHaveURL('/sign-in?sso=not_found');
  await expect(alert).toHaveText('Company SSO is not available here. Sign in with your password');
});
