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
  // Four controls, so this goes round more than once. On the way the browser itself can have the
  // focus, and then it is on the body. The page behind never gets it.
  for (let i = 0; i < 9; i += 1) {
    await page.keyboard.press('Tab');
    const isKept = await dialog.evaluate(
      (element) =>
        element.contains(document.activeElement) || document.activeElement === document.body,
    );
    expect(isKept).toBe(true);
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
  // An archived position keeps its code, so every run on the same database needs another one.
  const run = Date.now().toString(36);
  const title = `Night watch ${run}`;
  await page.goto('/settings/departments/positions');
  await signIn(page, accounts.companyAdmin);
  await page.getByRole('button', { name: 'Add a position' }).click();
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Code').fill(`N-${run}`);
  await page.keyboard.press('Enter');

  await page.getByRole('button', { name: `Archive ${title}` }).click();
  const dialog = page.getByRole('dialog', { name: `Archive ${title}?` });
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Archive' }).click();
  await expect(page.getByRole('rowheader', { name: title })).toHaveCount(0);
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
