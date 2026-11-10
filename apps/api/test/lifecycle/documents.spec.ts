import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MAX_DOCUMENT_BYTES, type EmployeeDocument } from '@crewledger/contracts';
import { AuditService } from '../../src/modules/audit';
import { DocumentStorage } from '../../src/modules/lifecycle/document-storage';
import { startApp, type TestApp } from '../app';
import { fernhill, type Fernhill, type Person } from '../approvals/fernhill';
import { overtakenBy } from '../overtaken';

const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n%%EOF\n');
const png = Buffer.from('\x89PNG\r\n\x1a\n\0\0\0\rIHDR', 'latin1');

describe('documents', () => {
  let t: TestApp;
  // Petra works in the warehouse, which Sol looks after as an HR partner. Hana is her manager,
  // Greta is a payroll admin and Ines a company admin.
  let f: Fernhill;

  beforeAll(async () => {
    t = await startApp();
    // For the requests that have to overtake each other.
    await t.app.listen(0);
  });
  afterAll(() => t.stop());
  beforeEach(async () => {
    await t.reset();
    f = await fernhill(t);
  });

  type Client = Person['client'];
  const listUrl = (person: Person) => `/api/app/employees/${person.employee.id}/documents`;
  const documentUrl = (id: string) => `/api/app/documents/${id}`;
  const downloadUrl = (id: string) => `${documentUrl(id)}/download`;

  const upload = (
    client: Client,
    about: Person,
    fields: Record<string, string>,
    content = pdf,
    filename = 'file.pdf',
  ) =>
    client
      .post(listUrl(about))
      .field({ aboutPay: 'false', ...fields })
      .attach('file', content, { filename });

  /** Sol adds a document about Petra. */
  const given = async (kind: string, more: Record<string, string> = {}) => {
    const res = await upload(f.sol.client, f.petra, { kind, ...more }).expect(201);
    return res.body as EmployeeDocument;
  };
  const kindsSeenBy = async (client: Client, about = f.petra) => {
    const res = await client.get(listUrl(about)).expect(200);
    return (res.body.items as EmployeeDocument[]).map((document) => document.kind);
  };
  const storedFiles = async () => {
    try {
      return await readdir(join(process.env.DOCUMENT_DIR!, f.companyId));
    } catch {
      return [];
    }
  };
  const bothAdmins = () =>
    f.person('Yusuf', f.marta, { roles: ['company_admin', 'payroll_admin'] });

  it('are uploaded, listed and downloaded again as an attachment', async () => {
    const res = await upload(
      f.sol.client,
      f.petra,
      { kind: 'certificate' },
      png,
      'Zeugnis 证书.jpeg',
    ).expect(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      employeeId: f.petra.employee.id,
      kind: 'certificate',
      aboutPay: false,
      fileName: 'Zeugnis 证书.png',
      mediaType: 'image/png',
      sizeBytes: png.length,
      uploadedAt: expect.any(String),
      uploadedBy: { id: f.sol.user.id, name: f.sol.user.displayName },
      canChange: true,
    });
    const list = await f.petra.client.get(listUrl(f.petra)).expect(200);
    expect(list.body).toEqual({
      items: [{ ...res.body, canChange: false }],
      canUpload: true,
      canUploadAboutPay: true,
    });

    const file = await f.petra.client
      .get(downloadUrl(res.body.id))
      .responseType('blob')
      .expect(200);
    expect(file.body).toEqual(png);
    expect(file.headers).toMatchObject({
      'content-type': 'image/png',
      'content-length': String(png.length),
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, no-store',
    });
    expect(file.headers['content-disposition']).toBe(
      `attachment; filename="Zeugnis ??.png"; filename*=UTF-8''Zeugnis%20%E8%AF%81%E4%B9%A6.png`,
    );
  });

  it('are listed with the newest first', async () => {
    await given('id_check');
    await given('contract');
    await given('other');
    expect(await kindsSeenBy(f.petra.client)).toEqual(['other', 'contract', 'id_check']);
  });

  it('get a name on disk that has nothing to do with the one they came with', async () => {
    await upload(f.petra.client, f.petra, { kind: 'other' }, pdf, 'Petra secret.pdf').expect(201);
    const files = await storedFiles();
    expect(files).toEqual([expect.stringMatching(/^[0-9a-f-]{36}$/)]);
    const path = join(process.env.DOCUMENT_DIR!, f.companyId, files[0]!);
    expect(await readFile(path)).toEqual(pdf);
    const row = await t.prisma.document.findFirstOrThrow();
    expect(row).toMatchObject({
      storageKey: `${f.companyId}/${files[0]}`,
      fileName: 'Petra secret.pdf',
    });
  });

  it('are recorded in the audit log without the name of the file', async () => {
    const res = await upload(
      f.sol.client,
      f.petra,
      { kind: 'contract' },
      pdf,
      'Petra earns a lot.pdf',
    ).expect(201);
    const entries = await t.prisma.auditEntry.findMany();
    expect(entries).toEqual([
      expect.objectContaining({
        companyId: f.companyId,
        actorId: f.sol.user.id,
        action: 'document.uploaded',
        targetType: 'document',
        targetId: res.body.id,
        details: { employeeId: f.petra.employee.id, kind: 'contract', aboutPay: true },
      }),
    ]);
    expect(JSON.stringify(entries)).not.toContain('Petra');
  });

  describe('when someone opens them', () => {
    const opened = () =>
      t.prisma.auditEntry.findMany({
        where: { action: 'document.opened' },
        orderBy: { id: 'asc' },
      });

    it('are recorded if they show pay or an ID number, and are about someone else', async () => {
      const contract = await given('contract');
      const card = await given('id_check');
      const certificate = await given('certificate');
      const all = [contract, card, certificate];
      for (const { id } of all) await f.petra.client.get(downloadUrl(id)).expect(200);
      expect(await opened()).toEqual([]);

      for (const { id } of all) await f.sol.client.get(downloadUrl(id)).expect(200);
      await f.ines.client.get(downloadUrl(contract.id)).expect(403);
      const common = {
        companyId: f.companyId,
        actorId: f.sol.user.id,
        targetType: 'document',
      };
      const employeeId = f.petra.employee.id;
      expect(await opened()).toMatchObject([
        {
          ...common,
          targetId: contract.id,
          details: { employeeId, kind: 'contract', aboutPay: true },
        },
        {
          ...common,
          targetId: card.id,
          details: { employeeId, kind: 'id_check', aboutPay: false },
        },
      ]);
    });

    it('stay closed if that cannot be recorded', async () => {
      const { id } = await given('contract');
      const record = jest.spyOn(t.app.get(AuditService), 'record');
      record.mockRejectedValueOnce(new Error('the database went away'));
      const res = await f.sol.client.get(downloadUrl(id)).expect(500);
      record.mockRestore();
      expect(res.text).not.toContain('PDF');
    });
  });

  it('leave nothing behind when they cannot be saved', async () => {
    const record = jest.spyOn(t.app.get(AuditService), 'record');
    record.mockRejectedValueOnce(new Error('the database went away'));
    await upload(f.sol.client, f.petra, { kind: 'other' }).expect(500);
    record.mockRestore();
    expect(await t.prisma.document.count()).toBe(0);
    expect(await storedFiles()).toEqual([]);
  });

  describe('that say nothing about pay', () => {
    it('are open to the person, their HR partner and company admins', async () => {
      const { id } = await given('id_check');
      for (const { client } of [f.petra, f.sol, f.ines]) {
        expect(await kindsSeenBy(client)).toEqual(['id_check']);
        await client.get(downloadUrl(id)).expect(200);
        await upload(client, f.petra, { kind: 'other' }).expect(201);
        await t.prisma.document.deleteMany({ where: { kind: 'other' } });
      }
    });

    it('are closed to managers, payroll admins and colleagues', async () => {
      const { id } = await given('id_check');
      const luis = await f.person('Luis', f.hana);
      const files = await storedFiles();
      for (const { client } of [f.hana, f.greta, luis]) {
        await client.get(listUrl(f.petra)).expect(403);
        await client.get(downloadUrl(id)).expect(403);
        await upload(client, f.petra, { kind: 'other' }).expect(403);
      }
      expect(await storedFiles()).toEqual(files);
    });

    it('are closed to the HR partner of another department', async () => {
      const { id } = await given('id_check');
      const elsewhere = await t.make.department(f.companyId);
      const partner = await t.as(
        await t.make.user(f.companyId, { roles: ['hr_partner'], hrDepartmentIds: [elsewhere.id] }),
      );
      await partner.get(listUrl(f.petra)).expect(403);
      await partner.get(downloadUrl(id)).expect(403);
      await upload(partner, f.petra, { kind: 'other' }).expect(403);
    });
  });

  describe('about pay', () => {
    it('are open to the person and to whoever may see their pay and their documents', async () => {
      const { id } = await given('contract');
      for (const { client } of [f.petra, f.sol, await bothAdmins()]) {
        expect(await kindsSeenBy(client)).toEqual(['contract']);
        await client.get(downloadUrl(id)).expect(200);
      }
    });

    it('do not show up for a company admin, who cannot open or add one either', async () => {
      const { id } = await given('contract');
      await given('id_check');
      const list = await f.ines.client.get(listUrl(f.petra)).expect(200);
      expect(list.body).toMatchObject({
        items: [{ kind: 'id_check' }],
        canUpload: true,
        canUploadAboutPay: false,
      });
      expect(list.text).not.toContain(id);
      // The audit log gives away the ID, so knowing it must not be enough.
      const res = await f.ines.client.get(downloadUrl(id)).expect(403);
      expect(res.body.code).toBe('forbidden');

      const files = await storedFiles();
      await upload(f.ines.client, f.petra, { kind: 'contract' }).expect(403);
      await upload(f.ines.client, f.petra, { kind: 'other', aboutPay: 'true' }).expect(403);
      expect(await storedFiles()).toEqual(files);
      expect(await t.prisma.document.count()).toBe(2);
    });

    it('stay closed to payroll admins and managers, who see pay but no documents', async () => {
      const { id } = await given('contract');
      for (const { client } of [f.greta, f.hana]) {
        await client.get(listUrl(f.petra)).expect(403);
        await client.get(downloadUrl(id)).expect(403);
        await upload(client, f.petra, { kind: 'contract' }).expect(403);
      }
    });

    it('can be of any kind, and a contract always is', async () => {
      const letter = await given('other', { aboutPay: 'true' });
      const contract = await given('contract', { aboutPay: 'false' });
      expect([letter.aboutPay, contract.aboutPay]).toEqual([true, true]);
      const res = await f.sol.client
        .post(listUrl(f.petra))
        .field('kind', 'contract')
        .attach('file', pdf, { filename: 'file.pdf' })
        .expect(201);
      expect(res.body.aboutPay).toBe(true);
      expect(await kindsSeenBy(f.ines.client)).toEqual([]);
      await f.ines.client.get(downloadUrl(letter.id)).expect(403);
    });

    it('include their own for a company admin, like for everyone else', async () => {
      await upload(f.ines.client, f.ines, { kind: 'contract' }).expect(201);
      expect(await kindsSeenBy(f.ines.client, f.ines)).toEqual(['contract']);
      // Ines works in the office, which nobody looks after.
      await f.sol.client.get(listUrl(f.ines)).expect(403);
    });

    // Decision D12 in docs/decisions-log.md.
    it('of someone who left from an archived department need both admin roles', async () => {
      const fax = await t.make.department(f.companyId, { name: 'Fax room' });
      const gone = await f.person('Dele', f.marta, { departmentId: fax.id, endDate: '2025-03-01' });
      const both = await bothAdmins();
      const { body } = await upload(both.client, gone, { kind: 'contract' }).expect(201);
      await t.prisma.department.update({ where: { id: fax.id }, data: { archivedAt: new Date() } });

      for (const { client } of [gone, both]) {
        expect(await kindsSeenBy(client, gone)).toEqual(['contract']);
        await client.get(downloadUrl(body.id)).expect(200);
      }
      await upload(gone.client, gone, { kind: 'other' }).expect(403);
      for (const { client } of [f.ines, f.greta, f.sol]) {
        await client.get(downloadUrl(body.id)).expect(403);
      }
    });
  });

  describe('that were filed wrongly', () => {
    /** Sends it from a page that is up to date, unless the body says what the page showed. */
    const correct = async (client: Client, id: string, body: object, status: number) => {
      const row = await t.prisma.document.findUnique({ where: { id } });
      const before = { kind: row?.kind ?? 'other', aboutPay: row?.aboutPay ?? false };
      return client
        .patch(documentUrl(id))
        .send({ before, ...body })
        .expect(status);
    };
    const recorded = () =>
      t.prisma.auditEntry.findMany({
        where: { action: { in: ['document.corrected', 'document.removed'] } },
        orderBy: { id: 'asc' },
      });
    const filedAs = async (id: string) => {
      const { kind, aboutPay } = await t.prisma.document.findUniqueOrThrow({ where: { id } });
      return [kind, aboutPay];
    };

    it('get the right kind, and stay open to the same people', async () => {
      const { id } = await given('certificate');
      await correct(f.ines.client, id, { kind: 'id_check' }, 204);
      for (const { client } of [f.petra, f.sol, f.ines]) {
        expect(await kindsSeenBy(client)).toEqual(['id_check']);
      }
    });

    it('are closed by a company admin who finds pay in them, and then only HR opens them', async () => {
      const { id } = await given('other');
      await correct(f.ines.client, id, { aboutPay: true }, 204);
      expect(await kindsSeenBy(f.ines.client)).toEqual([]);
      await f.ines.client.get(downloadUrl(id)).expect(403);
      await correct(f.ines.client, id, { aboutPay: false }, 403);
      await f.ines.client.delete(documentUrl(id)).expect(403);
      expect(await filedAs(id)).toEqual(['other', true]);

      await correct(f.sol.client, id, { aboutPay: false }, 204);
      expect(await kindsSeenBy(f.ines.client)).toEqual(['other']);
    });

    it('get the mark when they become a contract, and keep it when they stop being one', async () => {
      const { id } = await given('other');
      await correct(f.sol.client, id, { kind: 'contract' }, 204);
      expect(await filedAs(id)).toEqual(['contract', true]);
      for (const body of [{ aboutPay: false }, { kind: 'contract', aboutPay: false }]) {
        const res = await correct(f.sol.client, id, body, 422);
        expect(res.body).toMatchObject({
          code: 'contract_is_about_pay',
          errors: [{ path: 'aboutPay' }],
        });
      }
      await correct(f.sol.client, id, { kind: 'certificate' }, 204);
      expect(await filedAs(id)).toEqual(['certificate', true]);
      await correct(f.sol.client, id, { kind: 'other', aboutPay: false }, 204);
      expect(await filedAs(id)).toEqual(['other', false]);
    });

    it('leave in the audit log how they were filed, and only when that changed', async () => {
      const { id } = await given('contract');
      const kindAndMark = { kind: 'certificate', aboutPay: false };
      await correct(f.sol.client, id, kindAndMark, 204);
      await correct(f.sol.client, id, kindAndMark, 204);
      const entries = await recorded();
      expect(entries).toEqual([
        expect.objectContaining({
          companyId: f.companyId,
          actorId: f.sol.user.id,
          action: 'document.corrected',
          targetType: 'document',
          targetId: id,
          details: {
            employeeId: f.petra.employee.id,
            ...kindAndMark,
            before: { kind: 'contract', aboutPay: true },
          },
        }),
      ]);
    });

    it('are removed with their file, and what is left is in the audit log', async () => {
      const kept = await given('certificate');
      const res = await upload(
        f.sol.client,
        f.petra,
        { kind: 'id_check' },
        png,
        'Card of Luis.png',
      ).expect(201);
      const { id } = res.body as EmployeeDocument;
      await f.sol.client.delete(documentUrl(id)).expect(204);
      expect(await kindsSeenBy(f.petra.client)).toEqual(['certificate']);
      await f.sol.client.get(downloadUrl(id)).expect(404);
      await f.sol.client.delete(documentUrl(id)).expect(404);
      await correct(f.sol.client, id, { kind: 'other' }, 404);

      await t.flushOutbox();
      expect(await storedFiles()).toHaveLength(1);
      await f.petra.client.get(downloadUrl(kept.id)).expect(200);

      const entries = await t.prisma.auditEntry.findMany({ where: { targetId: id } });
      const details = { employeeId: f.petra.employee.id, kind: 'id_check', aboutPay: false };
      expect(entries).toHaveLength(2);
      expect(entries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ action: 'document.uploaded', details }),
          expect.objectContaining({
            action: 'document.removed',
            actorId: f.sol.user.id,
            details,
          }),
        ]),
      );
      expect(JSON.stringify(entries)).not.toContain('Luis');
    });

    it('stay, with their file, when removing them fails halfway', async () => {
      const { id } = await given('id_check');
      const record = jest.spyOn(t.app.get(AuditService), 'record');
      record.mockRejectedValueOnce(new Error('the database went away'));
      await f.sol.client.delete(documentUrl(id)).expect(500);
      record.mockRestore();
      await t.flushOutbox();
      await f.sol.client.get(downloadUrl(id)).expect(200);
    });

    it('lose their file also when the worker needs a second try', async () => {
      const { id } = await given('id_check');
      await f.sol.client.delete(documentUrl(id)).expect(204);
      await t.flushOutbox();
      await t.prisma.outboxEvent.updateMany({ data: { publishedAt: null } });
      await t.flushOutbox();
      expect(await storedFiles()).toEqual([]);
    });

    it('keep a mark that was put on after someone opened the page', async () => {
      const { id } = await given('other');
      const before = { kind: 'other', aboutPay: false };
      await correct(f.ines.client, id, { aboutPay: true }, 204);
      for (const change of [{ kind: 'certificate', aboutPay: false }, { kind: 'certificate' }]) {
        const res = await correct(f.sol.client, id, { before, ...change }, 409);
        expect(res.body.code).toBe('document_changed');
      }
      expect(await filedAs(id)).toEqual(['other', true]);
      // Someone who may not touch it any more does not hear that it changed.
      const res = await correct(f.ines.client, id, { before, kind: 'certificate' }, 403);
      expect(res.body.code).toBe('forbidden');
    });

    it('are not opened to more people by someone who did not see the mark yet', async () => {
      const { id } = await given('other');
      const res = await overtakenBy(
        t.prisma,
        (tx) => tx.document.update({ where: { id }, data: { aboutPay: true } }),
        () => correct(f.ines.client, id, { kind: 'certificate', aboutPay: false }, 409),
      );
      expect(res.body.code).toBe('document_changed');
      expect(await filedAs(id)).toEqual(['other', true]);
      expect(await recorded()).toEqual([]);
    });

    it('are not removed by someone who may not touch them since a moment ago', async () => {
      const { id } = await given('other');
      const res = await overtakenBy(
        t.prisma,
        (tx) => tx.document.update({ where: { id }, data: { aboutPay: true } }),
        () => f.ines.client.delete(documentUrl(id)),
      );
      expect([res.status, res.body.code]).toEqual([409, 'document_changed']);
      await f.sol.client.get(downloadUrl(id)).expect(200);
    });

    it('are not there for someone who was about to open them', async () => {
      const { id } = await given('other');
      const row = await t.prisma.document.findUniqueOrThrow({ where: { id } });
      await t.app.get(DocumentStorage).remove(row.storageKey);
      // The row is still there, so we have lost a file. That must not look like a normal day.
      await f.sol.client.get(downloadUrl(id)).expect(500);

      const open = jest.spyOn(t.app.get(DocumentStorage), 'open');
      open.mockImplementationOnce(async () => {
        await t.prisma.document.delete({ where: { id } });
        throw new Error('no such file');
      });
      const res = await f.sol.client.get(downloadUrl(id)).expect(404);
      open.mockRestore();
      expect(res.body.code).toBe('not_found');
    });

    it('can be removed once when two people do it at the same moment', async () => {
      const { id } = await given('other');
      const answers = await Promise.all(
        [f.sol, f.ines].map(({ client }) => client.delete(documentUrl(id))),
      );
      const statuses = answers.map((res) => res.status).sort();
      expect(statuses[0]).toBe(204);
      expect([404, 409]).toContain(statuses[1]);
      expect(await recorded()).toHaveLength(1);
    });

    it('are left to HR in your own file, unless you added them yourself', async () => {
      const contract = await given('contract');
      const own = await upload(f.petra.client, f.petra, { kind: 'other' }).expect(201);
      const list = await f.petra.client.get(listUrl(f.petra)).expect(200);
      expect(list.body.items).toMatchObject([
        { kind: 'other', canChange: true },
        { kind: 'contract', canChange: false },
      ]);
      for (const res of [
        await correct(f.petra.client, contract.id, { kind: 'other', aboutPay: false }, 403),
        await f.petra.client.delete(documentUrl(contract.id)),
      ]) {
        expect([res.status, res.body.code]).toEqual([403, 'own_document']);
      }
      await correct(f.petra.client, own.body.id, { kind: 'certificate' }, 204);
      await f.petra.client.delete(documentUrl(own.body.id)).expect(204);
      expect(await kindsSeenBy(f.petra.client)).toEqual(['contract']);
    });

    it('are left to someone else in the file of a company admin too', async () => {
      const yusuf = await bothAdmins();
      const { body } = await upload(yusuf.client, f.ines, { kind: 'other' }).expect(201);
      const res = await f.ines.client.delete(documentUrl(body.id)).expect(403);
      expect(res.body.code).toBe('own_document');
      await yusuf.client.delete(documentUrl(body.id)).expect(204);
    });

    it('cannot be changed by anyone who could not have added them', async () => {
      const { id } = await given('id_check');
      const luis = await f.person('Luis', f.hana);
      const elsewhere = await t.make.department(f.companyId);
      const partner = await t.as(
        await t.make.user(f.companyId, { roles: ['hr_partner'], hrDepartmentIds: [elsewhere.id] }),
      );
      for (const client of [f.hana.client, f.greta.client, luis.client, partner]) {
        await correct(client, id, { kind: 'other' }, 403);
        await client.delete(documentUrl(id)).expect(403);
      }
      const other = await fernhill(t);
      for (const { client } of [other.ines, other.sol, other.petra]) {
        await correct(client, id, { kind: 'other' }, 404);
        await client.delete(documentUrl(id)).expect(404);
      }
      await t.http().patch(documentUrl(id)).send({ kind: 'other' }).expect(401);
      await t.http().delete(documentUrl(id)).expect(401);
      expect(await filedAs(id)).toEqual(['id_check', false]);
    });

    it('cannot be changed by someone who left, also not what they added themself', async () => {
      const gone = await f.person('Dele', f.hana, { endDate: '2025-03-01' });
      const { body } = await upload(f.sol.client, gone, { kind: 'other' }).expect(201);
      await t.prisma.document.update({
        where: { id: body.id },
        data: { uploadedBy: gone.user.id },
      });
      const list = await gone.client.get(listUrl(gone)).expect(200);
      expect(list.body.items).toMatchObject([{ canChange: false }]);
      await correct(gone.client, body.id, { kind: 'certificate' }, 403);
      await gone.client.delete(documentUrl(body.id)).expect(403);
    });

    it('need something to change, and nothing else', async () => {
      const { id } = await given('other');
      for (const body of [
        {},
        { kind: 'payslip' },
        { aboutPay: 'false' },
        { kind: 'other', fileName: 'a.pdf' },
        { kind: 'certificate', employeeId: f.hana.employee.id },
        { kind: 'certificate', before: undefined },
        { kind: 'certificate', before: { kind: 'other' } },
      ]) {
        const res = await correct(f.sol.client, id, body, 422);
        expect(res.body.code).toBe('validation_failed');
      }
    });
  });

  it('do not exist for another company, or for a guest', async () => {
    const { id } = await given('id_check');
    const other = await fernhill(t);
    for (const { client } of [other.ines, other.sol, other.petra]) {
      await client.get(listUrl(f.petra)).expect(404);
      await client.get(downloadUrl(id)).expect(404);
      await upload(client, f.petra, { kind: 'other' }).expect(404);
    }
    await t.http().get(listUrl(f.petra)).expect(401);
    await t.http().get(downloadUrl(id)).expect(401);
    await t.http().post(listUrl(f.petra)).field('kind', 'other').expect(401);
    expect(await t.prisma.document.count()).toBe(1);
  });

  describe('are refused', () => {
    afterEach(async () => {
      expect(await t.prisma.document.count()).toBe(0);
      expect(await storedFiles()).toEqual([]);
    });

    it.each([
      ['a web page', Buffer.from('<html><script>alert(1)</script></html>')],
      ['a program', Buffer.from('MZ\x90\0', 'latin1')],
      ['nothing', Buffer.alloc(0)],
    ])('when they are %s that calls itself a PDF', async (_, content) => {
      const res = await f.sol.client
        .post(listUrl(f.petra))
        .field({ kind: 'other', aboutPay: 'false' })
        .attach('file', content, { filename: 'form.pdf', contentType: 'application/pdf' })
        .expect(422);
      expect(res.body).toMatchObject({ code: 'unsupported_file', errors: [{ path: 'file' }] });
    });

    it('above 10 MB', async () => {
      const content = Buffer.alloc(MAX_DOCUMENT_BYTES + 1, ' ');
      pdf.copy(content);
      const res = await upload(f.sol.client, f.petra, { kind: 'other' }, content).expect(413);
      expect(res.body).toMatchObject({ code: 'file_too_large', errors: [{ path: 'file' }] });
    });

    it('without a file, or with fields that do not fit', async () => {
      const post = () => f.sol.client.post(listUrl(f.petra));
      const empty = await post().field({ kind: 'other', aboutPay: 'false' }).expect(422);
      expect(empty.body).toMatchObject({ code: 'validation_failed', errors: [{ path: 'file' }] });
      await post().send({ kind: 'other', aboutPay: 'false' }).expect(422);
      await upload(f.sol.client, f.petra, { kind: 'payslip' }).expect(422);
      await upload(f.sol.client, f.petra, { kind: 'other', aboutPay: 'maybe' }).expect(422);
      await upload(f.sol.client, f.petra, { kind: 'other', uploadedBy: 'x' }).expect(422);
    });

    it('when nobody says whether they are about pay', async () => {
      const res = await f.sol.client
        .post(listUrl(f.petra))
        .field('kind', 'other')
        .attach('file', pdf, { filename: 'file.pdf' })
        .expect(422);
      expect(res.body).toMatchObject({
        code: 'validation_failed',
        errors: [{ path: 'aboutPay' }],
      });
    });
  });

  it('may have exactly 10 MB', async () => {
    const content = Buffer.alloc(MAX_DOCUMENT_BYTES, ' ');
    pdf.copy(content);
    const res = await upload(f.sol.client, f.petra, { kind: 'other' }, content).expect(201);
    expect(res.body.sizeBytes).toBe(10_485_760);
  });
});
