import { expect, test, type Page } from '@playwright/test';
import { accounts, signedInAs } from './accounts';
import { addContract, hireWren, openWrensChecklist } from './people';

const download = async (page: Page) => {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    // An earlier run on the same database has left one too.
    page.getByRole('link', { name: 'contract.pdf' }).first().click(),
  ]);
  expect(file.suggestedFilename()).toBe('contract.pdf');
  expect(await file.failure()).toBeNull();
};

/** The newest entry of one kind. */
const lastEntry = async (admin: Page, action: string) => {
  await admin.goto('/settings/audit');
  await admin.getByLabel('What happened').selectOption(action);
  await expect(admin).toHaveURL(/action=/);
  return admin.getByRole('table', { name: 'Audit log' }).getByRole('row').nth(1);
};

test('a contract is for the person and HR, and it is written down who opened it', async ({
  browser,
}) => {
  const sol = await signedInAs(browser, accounts.hrPartner);
  const profile = await addContract(sol);

  const petra = await signedInAs(browser, accounts.employee);
  await petra.goto(profile);
  await petra.getByRole('link', { name: 'Documents' }).click();
  await download(petra);
  await expect(petra.getByRole('heading', { name: 'Documents' })).toBeVisible();

  await sol.goto(`${profile}/documents`);
  await expect(sol.getByText(/^When you open a copy of an ID or/)).toBeVisible();
  await download(sol);

  const ines = await signedInAs(browser, accounts.companyAdmin);
  const entry = await lastEntry(ines, 'Document opened');
  await expect(entry).toContainText('Sol Marchetti');
  await expect(entry).toContainText('Kind: contract');
  await entry.getByRole('link', { name: 'Open the profile' }).click();
  await ines.getByRole('link', { name: 'Documents' }).click();
  await expect(ines.getByText('You cannot see what Petra earns')).toBeVisible();
  await expect(ines.getByRole('link', { name: 'contract.pdf' })).toHaveCount(0);
});

test('HR ticks off what is done for someone who joins', async ({ browser }) => {
  const sol = await signedInAs(browser, accounts.hrPartner);
  await hireWren(sol);
  const checklist = await openWrensChecklist(sol);
  const contract = checklist.getByRole('checkbox', { name: 'File the signed contract' });
  await contract.focus();
  await sol.keyboard.press('Space');
  await expect(checklist.getByText(/^Done by Sol Marchetti/)).toBeVisible();
  await expect(contract).toBeChecked();
  await expect(contract).toBeFocused();

  const ines = await signedInAs(browser, accounts.companyAdmin);
  const entry = await lastEntry(ines, 'Checklist task ticked off');
  await expect(entry).toContainText('Title: File the signed contract');

  await sol.keyboard.press('Space');
  await expect(checklist.getByText(/^Done by/)).toHaveCount(0);
  await expect(contract).not.toBeChecked();
});
