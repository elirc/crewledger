import crypto, { randomUUID } from 'node:crypto';
import { hashPassword, type User } from '@crewledger/db';
import { SessionsService } from '../../src/modules/identity/sessions.service';
import { Clock } from '../../src/platform/clock';
import { ENV, type Env } from '../../src/platform/env';
import { PrismaService } from '../../src/platform/prisma.service';
import { RedisService } from '../../src/platform/redis.service';
import { SessionMiddleware } from '../../src/platform/session';
import { startApp, type TestApp } from '../app';

const password = 'quiet orange bicycle';

describe('signing in and out', () => {
  let t: TestApp;
  let passwordHash: string;
  let companyId: string;

  beforeAll(async () => {
    t = await startApp();
    // One listening server, so that requests can run side by side.
    await t.app.listen(0);
    passwordHash = await hashPassword(password);
  });
  beforeEach(async () => {
    await t.reset();
    companyId = (await t.make.company()).id;
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => t.stop());

  /** A new address every time, because attempts are counted in Redis and outlive a test. */
  const account = async (data: Partial<User> = {}, company: string | null = companyId) => {
    const { id } = await t.make.user(company);
    return t.prisma.user.update({
      where: { id },
      data: { email: `${randomUUID()}@test.example`, passwordHash, ...data },
    });
  };
  const signIn = (email: string, secret = password, ip = '203.0.113.7') =>
    t
      .http()
      .post('/api/app/auth/sign-in')
      .set('x-forwarded-for', ip)
      .send({ email, password: secret });
  const cookieOf = (res: { headers: Record<string, unknown> }) =>
    (res.headers['set-cookie'] as string[] | undefined)?.[0] ?? '';
  const resolve = (cookie: string) =>
    t.app.get(SessionMiddleware).resolve(/cl_session=([^;]+)/.exec(cookie)![1]!);

  const someoneWaitsForALock = async () => {
    const waiting = await t.prisma.$queryRaw<unknown[]>`
      SELECT 1 FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`;
    return waiting.length > 0;
  };

  it('sets a cookie that scripts cannot read and that lasts 12 hours', async () => {
    const user = await account();
    const res = await signIn(`  ${user.email.toUpperCase()} `).expect(204);
    const cookie = cookieOf(res);
    expect(cookie).toMatch(/^cl_session=[\w-]{43}; Max-Age=43200; Path=\/; /);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).not.toContain('Secure');
    expect(await resolve(cookie)).toMatchObject({ type: 'user', userId: user.id, companyId });

    const [session] = await t.prisma.session.findMany();
    expect(cookie).not.toContain(session!.tokenHash);
  });

  it('marks the cookie as secure in production', async () => {
    jest.replaceProperty(t.app.get<Env>(ENV), 'NODE_ENV', 'production');
    const user = await account();
    expect(cookieOf(await signIn(user.email).expect(204))).toContain('; Secure');
  });

  it('ends the session after 12 hours, whatever the browser does', async () => {
    const clock = jest.spyOn(t.app.get(Clock), 'now');
    clock.mockReturnValue(new Date('2026-09-29T08:00:00Z'));
    const cookie = cookieOf(await signIn((await account()).email));
    clock.mockReturnValue(new Date('2026-09-29T19:59:59Z'));
    expect(await resolve(cookie)).not.toBeNull();
    clock.mockReturnValue(new Date('2026-09-29T20:00:00Z'));
    expect(await resolve(cookie)).toBeNull();
  });

  it('lets a system administrator in through the same door', async () => {
    const { id } = await t.make.user(null, { roles: ['system_admin'] });
    const email = `${randomUUID()}@test.example`;
    await t.prisma.user.update({ where: { id }, data: { email, passwordHash } });
    expect(await resolve(cookieOf(await signIn(email).expect(204)))).toMatchObject({
      type: 'system',
    });
  });

  it('gives every refusal the same answer after the same work', async () => {
    const suspended = await t.make.company({ status: 'suspended' });
    const refusals = {
      'unknown address': [`${randomUUID()}@test.example`, password],
      'wrong password': [(await account()).email, 'quiet orange tricycle'],
      'disabled account': [(await account({ disabledAt: new Date() })).email, password],
      'account without a password': [(await account({ passwordHash: null })).email, password],
      'suspended company': [(await account({}, suspended.id)).email, password],
      'no company and no role': [(await account({}, null)).email, password],
    } as const;
    const hashing = jest.spyOn(crypto, 'scrypt');
    for (const [reason, [email, secret]] of Object.entries(refusals)) {
      hashing.mockClear();
      const res = await signIn(email, secret);
      const { requestId: _, ...body } = res.body;
      expect({ reason, status: res.status, body }).toEqual({
        reason,
        status: 401,
        body: {
          type: 'about:blank',
          title: 'Not signed in',
          status: 401,
          code: 'invalid_credentials',
          detail: 'The email address or the password is not right',
        },
      });
      expect(cookieOf(res)).toBe('');
      expect({ reason, hashed: hashing.mock.calls.length }).toEqual({ reason, hashed: 1 });
    }
    expect(await t.prisma.session.count({ where: { revokedAt: null } })).toBe(0);
  });

  it('allows ten attempts, also when they arrive together', async () => {
    const user = await account();
    const wrong = await Promise.all(
      Array.from({ length: 12 }, () => signIn(user.email, 'quiet orange tricycle')),
    );
    expect(wrong.filter((res) => res.status === 401)).toHaveLength(10);
    const refused = wrong.filter((res) => res.status === 429);
    expect(refused).toHaveLength(2);
    expect(refused[0]!.body.code).toBe('too_many_attempts');

    // The right password does not help either, or the answer would confirm a guess.
    await signIn(user.email).expect(429);
    // The same person at another address, and another person at this one, can go on.
    await signIn(user.email, password, '203.0.113.8').expect(204);
    await signIn((await account()).email).expect(204);
  });

  it('allows a hundred attempts on one account, however many addresses they come from', async () => {
    const { email } = await account();
    const from = (n: number, secret?: string) => signIn(email, secret, `198.51.100.${n}`);
    // Real hashing would take longer than the test may.
    jest
      .spyOn(crypto, 'scrypt')
      .mockImplementation((_password, _salt, length, _options, done) =>
        done(null, Buffer.alloc(length)),
      );
    const guesses = await Promise.all(Array.from({ length: 101 }, (_, n) => from(n, 'a guess')));
    expect(guesses.filter((res) => res.status === 401)).toHaveLength(100);
    expect(guesses.filter((res) => res.status === 429)).toHaveLength(1);
    jest.restoreAllMocks();

    await from(200, password).expect(429);
    await signIn((await account()).email, password, '198.51.100.200').expect(204);
  });

  it('starts counting again after a successful sign-in', async () => {
    const { email } = await account();
    const fail = (times: number) =>
      Promise.all(Array.from({ length: times }, () => signIn(email, 'quiet orange tricycle')));
    await fail(9);
    await signIn(email).expect(204);
    expect((await fail(2)).map((res) => res.status)).toEqual([401, 401]);
  });

  it('still works when Redis does not', async () => {
    const { client } = t.app.get(RedisService);
    jest.spyOn(client, 'multi').mockImplementation(() => {
      throw new Error('connection refused');
    });
    jest.spyOn(client, 'del').mockRejectedValue(new Error('connection refused'));
    const { email } = await account();
    await signIn(email, 'quiet orange tricycle').expect(401);
    await signIn(email).expect(204);
  });

  it('opens no session when the password changed while it was being checked', async () => {
    const user = await account();
    const sessions = t.app.get(SessionsService);
    expect(await sessions.open(user.id, await hashPassword('the one before'))).toBeNull();
    expect(await t.prisma.session.count()).toBe(0);
    expect(await sessions.open(user.id, passwordHash)).not.toBeNull();
  });

  it('waits for a password change that is under way', async () => {
    const user = await account();
    const sessions = t.app.get(SessionsService);
    let opening: Promise<string | null> | undefined;
    let settled = false;
    await t.app.get(PrismaService).transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash: 'a new one' } });
      opening = sessions.open(user.id, passwordHash).finally(() => (settled = true));
      while (!settled && !(await someoneWaitsForALock())) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await sessions.revokeAll(tx, user.id);
    });
    expect(await opening).toBeNull();
    expect(await t.prisma.session.count({ where: { revokedAt: null } })).toBe(0);
  });

  it('refuses a body that is not an email address and a password', async () => {
    const res = await signIn('not an address', '').expect(422);
    expect(res.body.errors.map((e: { path: string }) => e.path)).toEqual(['email', 'password']);
  });

  describe('sign-out', () => {
    const signOut = (cookie: string) =>
      t.http().post('/api/app/auth/sign-out').set('cookie', cookie);

    it('ends this session on the server, and no other', async () => {
      const user = await account();
      const here = await t.make.cookieFor(user);
      const elsewhere = await t.make.cookieFor(user);
      const res = await signOut(here).expect(204);
      expect(cookieOf(res)).toMatch(/^cl_session=; Path=\/; Expires=Thu, 01 Jan 1970/);
      expect(await resolve(here)).toBeNull();
      expect(await resolve(elsewhere)).not.toBeNull();
    });

    it('is fine with a session that is gone, and with none at all', async () => {
      const cookie = await t.make.cookieFor(await account());
      await signOut(cookie).expect(204);
      await signOut(cookie).expect(204);
      await t.http().post('/api/app/auth/sign-out').expect(204);
    });

    it('revokes a session that was not usable at that moment', async () => {
      const cookie = await t.make.cookieFor(await account());
      const status = (value: 'active' | 'suspended') =>
        t.prisma.company.update({ where: { id: companyId }, data: { status: value } });
      await status('suspended');
      await signOut(cookie).expect(204);
      await status('active');
      expect(await resolve(cookie)).toBeNull();
    });
  });
});
