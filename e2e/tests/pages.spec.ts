import { expect, test, type Page } from '@playwright/test';
import { accounts, signedInAs, signIn } from './accounts';
import { askForLeave, mondayIn } from './leave';
import { addContract, hireWren, openWrensChecklist } from './people';

interface View {
  name: string;
  path: string;
  heading: string;
  /** Opens a menu or a dialog. The picture then shows what fits on the screen. */
  open?: (page: Page) => Promise<void>;
  /** For something that `open` changed in the page itself. */
  wholePage?: boolean;
}

const press = (name: string) => (page: Page) => page.getByRole('button', { name }).click();

const views: Record<string, View[]> = {
  guest: [
    { name: 'sign-in', path: '/sign-in', heading: 'Sign in' },
    { name: 'sign-in-refused', path: '/sign-in?sso=sso_expired', heading: 'Sign in' },
  ],
  employee: [
    { name: 'home', path: '/', heading: 'Hello, Petra Vance' },
    {
      name: 'account-menu',
      path: '/',
      heading: 'Hello, Petra Vance',
      open: press('Account of Petra Vance'),
    },
    { name: 'people', path: '/people', heading: 'People' },
    { name: 'people-nobody', path: '/people?q=nobody-at-all', heading: 'People' },
    {
      name: 'org-chart',
      path: '/org',
      heading: 'Org chart',
      wholePage: true,
      open: async (page) => {
        await press('Show 5 reports of Marta Lindgren')(page);
        await press('Show 2 reports of Owen Castellan')(page);
        await press('Show 2 reports of Hana Brook')(page);
      },
    },
    { name: 'approvals-nothing', path: '/approvals', heading: 'Nothing waits for you' },
    { name: 'checklists-nothing', path: '/checklists', heading: 'You have no checklist' },
    { name: 'no-access', path: '/settings/users', heading: 'You do not have access to this page' },
    { name: 'not-found', path: '/nowhere', heading: 'We could not find that page' },
  ],
  hrPartner: [
    {
      name: 'departments-hr-partner',
      path: '/settings/departments',
      heading: 'Departments and positions',
    },
    { name: 'hire', path: '/people/new', heading: 'Hire someone' },
    {
      name: 'hire-refused',
      path: '/people/new',
      heading: 'Hire someone',
      wholePage: true,
      open: async (page) => {
        await page.getByRole('button', { name: 'Hire' }).click();
        await page.getByRole('alert').waitFor();
      },
    },
  ],
  companyAdmin: [
    { name: 'home-admin', path: '/', heading: 'Hello, Ines Duval' },
    { name: 'company', path: '/settings/company', heading: 'Company' },
    {
      name: 'company-choose-calendar',
      path: '/settings/company',
      heading: 'Company',
      open: async (page) => {
        await press('Choose a calendar')(page);
        await page.getByLabel('First day').fill('2024-01-01');
        await page.getByText('Public holidays in 2024').waitFor();
      },
    },
    { name: 'users', path: '/settings/users', heading: 'Users' },
    {
      name: 'users-change-roles',
      path: '/settings/users',
      heading: 'Users',
      open: press('Change the roles of Sol Marchetti'),
    },
    { name: 'departments', path: '/settings/departments', heading: 'Departments and positions' },
    {
      name: 'departments-add',
      path: '/settings/departments',
      heading: 'Departments and positions',
      open: press('Add a department'),
    },
    {
      name: 'departments-archive',
      path: '/settings/departments',
      heading: 'Departments and positions',
      open: press('Archive Warehouse'),
    },
    {
      name: 'positions',
      path: '/settings/departments/positions',
      heading: 'Departments and positions',
    },
  ],
  systemAdmin: [{ name: 'home-system-admin', path: '/', heading: 'Hello, Platform support' }],
};

/** Takes a picture for the artifact of the CI run, and checks that nothing sticks out. */
async function look(page: Page, name: string, width: number, fullPage = true) {
  await expect(page.getByText(/^Loading/)).toHaveCount(0);
  await page.screenshot({
    path: `screenshots/${width}/${name}.png`,
    fullPage,
    animations: 'disabled',
  });
  const tooWide = await page.evaluate(() => {
    const { scrollWidth, clientWidth } = document.documentElement;
    return scrollWidth - clientWidth;
  });
  // Soft, so that one page that is too wide does not cost us the pictures of the others.
  expect.soft(tooWide, `${name} sticks out at ${width} px`).toBeLessThanOrEqual(0);
}

for (const width of [1280, 360]) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: 800 } });

    for (const [who, pages] of Object.entries(views)) {
      test(`every page fits for ${who}`, async ({ page }) => {
        test.slow();
        if (who !== 'guest') {
          await page.goto('/');
          await signIn(page, accounts[who as keyof typeof accounts]);
          await expect(page.getByRole('heading', { name: /^Hello/ })).toBeVisible();
        }
        for (const view of pages) {
          await page.goto(view.path);
          await expect(page.getByRole('heading', { name: view.heading })).toBeVisible();
          await view.open?.(page);
          await look(page, view.name, width, !view.open || view.wholePage);
        }
      });
    }

    test('a profile fits, also with the form open', async ({ page }) => {
      await page.goto('/people?q=vance');
      await signIn(page, accounts.employee);
      await page.getByRole('link', { name: 'Petra Vance' }).click();
      await expect(page.getByRole('heading', { name: 'Private details' })).toBeVisible();
      await look(page, 'profile-own', width);
      await press('Change contact details')(page);
      await look(page, 'profile-own-change', width);
      await page.goto('/people?q=amado');
      await page.getByRole('link', { name: 'Luis Amado' }).click();
      await expect(page.getByRole('heading', { name: 'Luis Amado' })).toBeVisible();
      await look(page, 'profile-colleague', width);
    });

    test('the history of someone fits, also with the dialogs open', async ({ page }) => {
      test.slow();
      const open = async (tab: string, heading: string) => {
        await page.getByRole('link', { name: tab, exact: true }).click();
        await expect(page.getByRole('heading', { name: heading })).toBeVisible();
      };
      await page.goto('/people?q=amado');
      await signIn(page, accounts.hrPartner);
      await expect(page.getByRole('link', { name: 'Luis Amado' })).toBeVisible();
      await look(page, 'people-hr-partner', width);
      await page.getByRole('link', { name: 'Luis Amado' }).click();
      await expect(page.getByRole('link', { name: 'Pay', exact: true })).toBeVisible();
      await look(page, 'profile-hr-partner', width);

      await open('Job', 'Job history');
      await look(page, 'profile-job', width);
      await press('Change job')(page);
      await expect(page.getByLabel('Position')).toBeVisible();
      await look(page, 'profile-job-change', width, false);
      await page.keyboard.press('Escape');

      await open('Manager', 'Managers over time');
      await look(page, 'profile-manager', width);
      await press('Change manager')(page);
      await page.getByRole('searchbox').fill('o');
      await expect(page.getByRole('radio', { name: 'Dele Osei, Delivery lead' })).toBeVisible();
      await look(page, 'profile-manager-change', width, false);
      // Escape would only empty the search field.
      await press('Cancel')(page);

      await open('Pay', 'Pay history');
      await look(page, 'profile-pay', width);

      await page.goto('/people?q=brook');
      await page.getByRole('link', { name: 'Hana Brook' }).click();
      await press('End employment')(page);
      await look(page, 'profile-end', width, false);
      await page.getByLabel('Last day worked').fill('2099-12-31');
      await page.getByLabel('Reason').selectOption('Retired');
      await page.getByRole('dialog').getByRole('button', { name: 'End employment' }).click();
      await expect(page.getByRole('link', { name: 'Petra Vance' })).toBeVisible();
      await look(page, 'profile-end-refused', width, false);
    });

    test('documents, checklists and the audit log fit', async ({ browser, page }) => {
      test.slow();
      await page.goto('/');
      await signIn(page, accounts.hrPartner);
      await expect(page.getByRole('heading', { name: /^Hello/ })).toBeVisible();
      const profile = await addContract(page);
      await page.goto(`${profile}/documents`);
      await expect(page.getByRole('link', { name: 'contract.pdf' }).first()).toBeVisible();
      await look(page, 'profile-documents', width);

      await hireWren(page);
      const checklist = await openWrensChecklist(page);
      await checklist.getByRole('checkbox', { name: 'Create a laptop login' }).check();
      await expect(checklist.getByText(/^Done by Sol Marchetti/)).toBeVisible();
      await look(page, 'checklists-people', width);

      const admin = await signedInAs(browser, accounts.companyAdmin);
      await admin.setViewportSize({ width, height: 800 });
      await admin.goto(`${profile}/documents`);
      await expect(admin.getByText(/^You cannot see what Petra earns/)).toBeVisible();
      await look(admin, 'profile-documents-admin', width);
      await admin.goto('/settings/audit');
      await expect(admin.getByText('Title: Create a laptop login').first()).toBeVisible();
      await look(admin, 'audit', width);
      await admin.getByRole('button', { name: 'Only show what Sol Marchetti did' }).first().click();
      await admin.getByText('As it was recorded').first().click();
      await expect(admin.getByText('Only what Sol Marchetti did')).toBeVisible();
      await look(admin, 'audit-one-person', width, false);
    });

    test('approvals fit, also with the dialogs open', async ({ browser, page }) => {
      test.slow();
      const petra = await signedInAs(browser, accounts.employee);
      await petra.setViewportSize({ width, height: 800 });
      const summary = await askForLeave(petra, mondayIn(5));

      await page.goto('/approvals');
      await signIn(page, accounts.manager);
      await expect(page.getByRole('link', { name: summary })).toBeVisible();
      await look(page, 'approvals-waiting', width);
      await press(`Approve: ${summary}`)(page);
      await look(page, 'approvals-approve', width, false);
      await page.keyboard.press('Escape');
      await press(`Reject: ${summary}`)(page);
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: 'Reject' }).click();
      await expect(dialog.getByRole('alert')).toBeVisible();
      await look(page, 'approvals-reject-refused', width, false);
      await dialog.getByLabel('Why you reject it').fill('Two others are away');
      await dialog.getByRole('button', { name: 'Reject' }).click();
      await expect(dialog).toHaveCount(0);

      await page.getByRole('link', { name: 'Done', exact: true }).click();
      await expect(page.getByRole('link', { name: summary }).first()).toBeVisible();
      await look(page, 'approvals-done', width);
      await petra.goto('/approvals/sent');
      await expect(petra.getByRole('link', { name: summary }).first()).toBeVisible();
      await look(petra, 'approvals-sent', width);

      await page.getByRole('link', { name: 'Stand-ins' }).click();
      await press('Add a stand-in')(page);
      await dialog.getByRole('searchbox').fill('osei');
      await dialog.getByRole('radio', { name: 'Dele Osei, Delivery lead' }).check();
      await look(page, 'stand-ins-add', width, false);
      await dialog.getByLabel('Last day').fill('2099-12-31');
      await dialog.getByRole('button', { name: 'Add' }).click();
      const end = page.getByRole('button', { name: 'End it for Dele Osei' });
      await expect(end).toBeVisible();
      await look(page, 'stand-ins', width);
      await end.click();
      await dialog.getByRole('button', { name: 'End it' }).click();
      await expect(end).toHaveCount(0);
    });
  });
}

test('the menu opens on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  await signIn(page, accounts.companyAdmin);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(page.getByRole('heading', { name: /^Hello/ })).toBeVisible();
  await expect(nav).toBeHidden();
  await press('Menu')(page);
  await expect(nav).toBeVisible();
  await look(page, 'menu', 360, false);
  await nav.getByRole('link', { name: 'Users' }).click();
  await expect(page.getByRole('heading', { name: 'Users' })).toBeVisible();
  await expect(nav).toBeHidden();
});
