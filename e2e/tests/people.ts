import { expect, type Locator, type Page } from '@playwright/test';

/** Far enough ahead that nobody who starts then shows up in the lists and pictures of today. */
export const dayFromNow = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

interface Department {
  id: string;
  code: string;
  children: Department[];
}

/** Hires a driver called Wren Tully without the page for it. Only for an HR partner. */
export async function hireWren(page: Page): Promise<void> {
  const read = async (path: string) => (await page.request.get(path)).json();
  const tree: Department[] = (await read('/api/app/org/departments')).items;
  const departments = tree.flatMap((one) => [one, ...one.children]);
  const positions: { id: string; title: string }[] = (await read('/api/app/org/positions')).items;
  const answer = await page.request.post('/api/app/employees', {
    data: {
      firstName: 'Wren',
      lastName: 'Tully',
      // An address can never be used again, so every run on the same database needs another one.
      workEmail: `wren.${Date.now().toString(36)}@fernhill.example`,
      birthDate: null,
      nationalId: null,
      startDate: dayFromNow(40),
      job: {
        departmentId: departments.find(({ code }) => code === 'DEL')!.id,
        positionId: positions.find(({ title }) => title === 'Driver')!.id,
        employmentType: 'full_time',
        weeklyMinutes: 2400,
      },
      managerId: null,
      compensation: { payType: 'hourly', amountMinor: 1900, overtimeEligible: true },
      createAccount: false,
    },
  });
  expect(answer.ok(), await answer.text()).toBe(true);
}

/** Opens the checklists of other people. The one of Wren is made a moment after the hiring. */
export async function openWrensChecklist(page: Page): Promise<Locator> {
  // The newest is on top, if there are some of an earlier run.
  const checklist = page.getByRole('region', { name: 'Wren Tully joins' }).first();
  await expect(async () => {
    await page.goto('/checklists/people');
    await expect(checklist).toBeVisible({ timeout: 2_000 });
  }).toPass();
  return checklist;
}

/** Adds a contract for Petra Vance without a page for it. Returns the address of her profile. */
export async function addContract(page: Page): Promise<string> {
  const found = await (await page.request.get('/api/app/employees?q=vance')).json();
  const { id } = found.items[0];
  const answer = await page.request.post(`/api/app/employees/${id}/documents`, {
    multipart: {
      kind: 'contract',
      file: {
        name: 'contract.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4\nA contract that somebody made up for a test.'),
      },
    },
  });
  expect(answer.ok(), await answer.text()).toBe(true);
  return `/people/${id}`;
}
