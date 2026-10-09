import { AuditService } from '../../src/modules/audit';
import type { Actor } from '../../src/platform/actor';
import { PrismaService } from '../../src/platform/prisma.service';
import { startApp, type TestApp } from '../app';

const id = '0197a5b0-0000-7000-8000-00000000000';

describe('AuditService', () => {
  let t: TestApp;
  let companyId: string;
  beforeAll(async () => {
    t = await startApp();
  });
  beforeEach(async () => {
    await t.reset();
    companyId = (await t.make.company()).id;
  });
  afterAll(() => t.stop());

  const record = (actor: Exclude<Actor, { type: 'guest' }>, company: string | null = companyId) =>
    t.app
      .get(PrismaService)
      .transaction((tx) =>
        t.app
          .get(AuditService)
          .record(tx, actor, 'probe.changed', { type: 'probe', id: `${id}9`, companyId: company }),
      );

  it('files what a system administrator does under the company it was done to', async () => {
    await record({
      type: 'system',
      userId: `${id}1`,
      sessionId: `${id}2`,
      roles: ['system_admin'],
    });
    expect(await t.prisma.auditEntry.findMany()).toMatchObject([
      {
        companyId,
        actorType: 'system',
        actorId: `${id}1`,
        action: 'probe.changed',
        targetType: 'probe',
        targetId: `${id}9`,
        details: {},
      },
    ]);
  });

  it('names the key when a program made the change', async () => {
    await record({ type: 'apiKey', keyId: `${id}3`, companyId, scopes: [] });
    expect(await t.prisma.auditEntry.findMany()).toMatchObject([
      { companyId, actorType: 'apiKey', actorId: `${id}3` },
    ]);
  });

  it('can say that a change is about no company', async () => {
    await record(
      { type: 'system', userId: `${id}1`, sessionId: `${id}2`, roles: ['system_admin'] },
      null,
    );
    expect(await t.prisma.auditEntry.findMany()).toMatchObject([{ companyId: null }]);
  });
});
