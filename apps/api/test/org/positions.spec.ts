import { startApp, type TestApp } from '../app';

describe('positions', () => {
  let t: TestApp;
  let companyId: string;
  let picker: { id: string };
  let admin: Awaited<ReturnType<TestApp['as']>>;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());

  beforeEach(async () => {
    await t.reset();
    companyId = (await t.make.company()).id;
    picker = await t.make.position(companyId, 'Picker');
    admin = await t.as(await t.make.user(companyId, { roles: ['company_admin'] }));
  });

  const url = (id: string, action = '') => `/api/app/org/positions/${id}${action}`;
  const titles = async (client = admin) => {
    const res = await client.get('/api/app/org/positions').expect(200);
    return (res.body.items as { title: string }[]).map((position) => position.title);
  };

  it('are created, renamed and listed by title', async () => {
    const body = { code: 'drv', title: 'Driver' };
    const res = await admin.post('/api/app/org/positions').send(body).expect(201);
    expect(res.body).toEqual({ id: expect.any(String), code: 'DRV', title: 'Driver' });
    await admin.patch(url(picker.id)).send({ title: 'Order picker' }).expect(200);
    expect(await titles()).toEqual(['Driver', 'Order picker']);
    const again = await admin.post('/api/app/org/positions').send(body).expect(409);
    expect(again.body.code).toBe('code_taken');
  });

  it('stay with the people who hold them when archived, but leave the list', async () => {
    const holder = await t.make.employee(companyId, { positionId: picker.id });
    await admin.post(url(picker.id, '/archive')).expect(204);
    await admin.post(url(picker.id, '/archive')).expect(204);
    expect(await titles()).toEqual([]);
    const job = await t.prisma.jobAssignment.findFirstOrThrow({
      where: { employeeId: holder.id },
    });
    expect(job.positionId).toBe(picker.id);
    const res = await admin.patch(url(picker.id)).send({ title: 'Packer' }).expect(409);
    expect(res.body.code).toBe('position_archived');
  });

  it('are shared by the company, so an HR partner can read but not change them', async () => {
    const department = await t.make.department(companyId);
    const partner = await t.as(
      await t.make.user(companyId, { roles: ['hr_partner'], hrDepartmentIds: [department.id] }),
    );
    expect(await titles(partner)).toEqual(['Picker']);
    await partner.post('/api/app/org/positions').send({ code: 'X', title: 'X' }).expect(403);
    await partner.patch(url(picker.id)).send({ title: 'X' }).expect(403);
    await partner.post(url(picker.id, '/archive')).expect(403);
  });

  it('do not exist for another company', async () => {
    const other = (await t.make.company()).id;
    const stranger = await t.as(await t.make.user(other, { roles: ['company_admin'] }));
    expect(await titles(stranger)).toEqual([]);
    await stranger.patch(url(picker.id)).send({ title: 'Mine' }).expect(404);
    await stranger.post(url(picker.id, '/archive')).expect(404);
  });
});
