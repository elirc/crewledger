/** Petra and the people around her, the way the API describes them. */
export const petra = {
  id: 'petra',
  number: 'F0004',
  firstName: 'Petra',
  lastName: 'Vance',
  workEmail: 'petra.vance@fernhill.example',
  status: 'active',
  positionTitle: 'Picker',
  departmentName: 'Warehouse',
};
export const profile = {
  ...petra,
  startDate: '2025-01-06',
  manager: { id: 'hana', name: 'Hana Brook' },
  isSelf: false,
  canUpdateContact: false,
};
export const privateDetails = {
  phone: '555 0100',
  personalEmail: null,
  address: '1 Test Lane',
  birthDate: '1990-04-02',
  nationalId: 'FAKE-ID-00000004',
  endDate: null as string | null,
};
/** What someone sees who looks after her, and may end her employment. */
export const lookedAfter = {
  ...profile,
  canUpdateContact: true,
  private: { ...privateDetails, endReason: null as string | null },
};

const warehouse = { id: 'ware', parentId: 'ops', code: 'WARE', name: 'Warehouse' };
const operations = { id: 'ops', parentId: null, code: 'OPS', name: 'Operations' };
const finance = { id: 'fin', parentId: null, code: 'FIN', name: 'Finance' };
/** An HR partner who looks after Operations sees it like this. */
export const departments = {
  items: [
    {
      ...operations,
      canUpdate: true,
      children: [{ ...warehouse, canUpdate: true, children: [] }],
    },
    { ...finance, canUpdate: false, children: [] },
  ],
};
export const positions = {
  items: [
    { id: 'picker', code: 'P004', title: 'Picker' },
    { id: 'packer', code: 'P005', title: 'Packer' },
  ],
};

export const picker = {
  department: { id: 'ware', name: 'Warehouse' },
  position: { id: 'picker', title: 'Picker' },
  employmentType: 'full_time',
  weeklyMinutes: 2400,
};
export const jobs = {
  kind: 'job',
  items: [{ ...picker, effectiveFrom: '2025-01-06', effectiveTo: null }],
};
/** Today, for someone who may not see her pay. */
export const asOfToday = { day: '2026-10-09', job: picker, manager: profile.manager };

/** The two answers that every tab of a profile needs. */
export const profileOf = (person: object, asOf: object = asOfToday) => ({
  'GET /api/app/employees/petra': person,
  'GET /api/app/employees/petra/as-of': asOf,
});
