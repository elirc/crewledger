import type { Page } from '@playwright/test';

/** Some of the accounts of the demo seed. CONTRIBUTING.md has all of them. */
export const accounts = {
  employee: 'petra.vance@fernhill.example',
  hrPartner: 'sol.marchetti@fernhill.example',
  companyAdmin: 'ines.duval@fernhill.example',
  systemAdmin: 'support@crewledger.example',
};

/** Fills in the sign-in page, which has to be open. */
export async function signIn(page: Page, email: string) {
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password').fill('crewledger-demo');
  await page.getByRole('button', { name: 'Sign in' }).click();
}
