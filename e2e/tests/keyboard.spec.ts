import { expect, test } from '@playwright/test';
import { accounts, signIn } from './accounts';

test('a dialog keeps the focus, and gives it back', async ({ page }) => {
  await page.goto('/settings/departments/positions');
  await signIn(page, accounts.companyAdmin);
  const add = page.getByRole('button', { name: 'Add a position' });
  const dialog = page.getByRole('dialog');
  await add.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Title')).toBeFocused();
  // Four controls, so this goes round more than once. It never reaches the page behind.
  for (let i = 0; i < 9; i += 1) {
    await page.keyboard.press('Tab');
    expect(await add.evaluate((button) => button === document.activeElement)).toBe(false);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(add).toBeFocused();
});

test('a change that is refused leaves the focus where it was', async ({ page }) => {
  await page.goto('/settings/departments/positions');
  await signIn(page, accounts.companyAdmin);
  await page.getByRole('button', { name: 'Add a position' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Title').fill('Another picker');
  await dialog.getByLabel('Code').fill('P004');
  const add = dialog.getByRole('button', { name: 'Add' });
  await add.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(add).toBeFocused();
});

test('the focus is not lost when the button that had it is gone', async ({ page }) => {
  await page.goto('/settings/departments/positions');
  await signIn(page, accounts.companyAdmin);
  await page.getByRole('button', { name: 'Add a position' }).click();
  await page.getByLabel('Title').fill('Night watch');
  await page.getByLabel('Code').fill('NIGHT');
  await page.keyboard.press('Enter');

  await page.getByRole('button', { name: 'Archive Night watch' }).click();
  const dialog = page.getByRole('dialog', { name: 'Archive Night watch?' });
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Archive' }).click();
  await expect(page.getByRole('rowheader', { name: 'Night watch' })).toHaveCount(0);
  await expect(page.getByRole('main')).toBeFocused();
});

test('the first Tab leads past the navigation', async ({ page }) => {
  await page.goto('/people');
  await signIn(page, accounts.employee);
  await expect(page.getByRole('heading', { name: 'People' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'People' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Name, number or email')).toBeFocused();
});
