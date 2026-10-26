import { expect, type Browser, type Page } from '@playwright/test';

/** Some of the accounts of the demo seed. CONTRIBUTING.md has all of them. */
export const accounts = {
  employee: 'petra.vance@fernhill.example',
  manager: 'hana.brook@fernhill.example',
  otherLead: 'dele.osei@fernhill.example',
  hrPartner: 'sol.marchetti@fernhill.example',
  companyAdmin: 'ines.duval@fernhill.example',
  systemAdmin: 'support@crewledger.example',
};

const password = 'crewledger-demo';

/** Fills in the sign-in page, which has to be open. */
export async function signIn(page: Page, email: string) {
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/** Somebody else at the same time, in a browser window of their own. */
export async function signedInAs(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext();
  const answer = await context.request.post('/api/app/auth/sign-in', { data: { email, password } });
  expect(answer.ok(), await answer.text()).toBe(true);
  return context.newPage();
}
