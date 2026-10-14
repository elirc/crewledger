import { expect, test, type Page } from '@playwright/test';
import { accounts, signIn } from './accounts';

interface View {
  name: string;
  path: string;
  heading: string;
  /** Opens a menu or a dialog. The picture then shows what fits on the screen. */
  open?: (page: Page) => Promise<void>;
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
      open: async (page) => {
        await press('Show 5 reports of Marta Lindgren')(page);
        await press('Show 2 reports of Owen Castellan')(page);
        await press('Show 2 reports of Hana Brook')(page);
      },
    },
    { name: 'no-access', path: '/settings/users', heading: 'You do not have access to this page' },
    { name: 'not-found', path: '/nowhere', heading: 'We could not find that page' },
  ],
  hrPartner: [
    {
      name: 'departments-hr-partner',
      path: '/settings/departments',
      heading: 'Departments and positions',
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
          await look(page, view.name, width, !view.open || view.name === 'org-chart');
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
