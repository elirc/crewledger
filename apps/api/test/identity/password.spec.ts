import { randomUUID } from 'node:crypto';
import { hashPassword, type User } from '@crewledger/db';
import { SessionMiddleware } from '../../src/platform/session';
import { startApp, type TestApp } from '../app';

const oldPassword = 'quiet orange bicycle';
const newPassword = 'seven wooden kites';

describe('POST /api/app/me/password', () => {
  let t: TestApp;
  let passwordHash: string;
  let user: User;

  beforeAll(async () => {
    t = await startApp();
    await t.app.listen(0);
    passwordHash = await hashPassword(oldPassword);
  });
  beforeEach(async () => {
    await t.reset();
    user = await account((await t.make.company()).id);
  });
  afterAll(() => t.stop());

  const account = async (companyId: string | null, hash: string | null = passwordHash) => {
    const { id } = await t.make.user(companyId, { roles: companyId ? [] : ['system_admin'] });
    return t.prisma.user.update({
      where: { id },
      data: { email: `${randomUUID()}@test.example`, passwordHash: hash },
    });
  };
  const change = (cookie: string, body: object) =>
    t.http().post('/api/app/me/password').set('cookie', cookie).send(body);
  const signIn = (password: string) =>
    t.http().post('/api/app/auth/sign-in').send({ email: user.email, password });
  const works = async (cookie: string) =>
    (await t.app.get(SessionMiddleware).resolve(cookie.split('=')[1]!)) !== null;

  it('replaces the password and ends every other session of this person', async () => {
    const colleague = await t.make.cookieFor(await account(user.companyId));
    const here = await t.make.cookieFor(user);
    const elsewhere = await t.make.cookieFor(user);
    await change(here, { currentPassword: oldPassword, newPassword }).expect(204);

    expect(await works(here)).toBe(true);
    expect(await works(elsewhere)).toBe(false);
    expect(await works(colleague)).toBe(true);
    await signIn(oldPassword).expect(401);
    await signIn(newPassword).expect(204);
  });

  it('changes nothing without the current password', async () => {
    const here = await t.make.cookieFor(user);
    const elsewhere = await t.make.cookieFor(user);
    const res = await change(here, { currentPassword: 'a guess', newPassword }).expect(422);
    expect(res.body).toMatchObject({
      code: 'wrong_password',
      errors: [{ path: 'currentPassword' }],
    });
    expect(await works(elsewhere)).toBe(true);
    await signIn(oldPassword).expect(204);
  });

  it('wants at least 12 characters', async () => {
    const cookie = await t.make.cookieFor(user);
    const send = (value: string) =>
      change(cookie, { currentPassword: oldPassword, newPassword: value });
    const res = await send('eleven char').expect(422);
    expect(res.body.errors).toEqual([
      { path: 'newPassword', message: 'Use at least 12 characters' },
    ]);
    await send('twelve chars').expect(204);
  });

  it('lets only one of two changes at the same moment through', async () => {
    const cookie = await t.make.cookieFor(user);
    const answers = await Promise.all(
      ['first new password', 'second new password'].map((value) =>
        change(cookie, { currentPassword: oldPassword, newPassword: value }),
      ),
    );
    expect(answers.filter((res) => res.status === 204)).toHaveLength(1);
  });

  it('stops someone who guesses with a stolen session', async () => {
    const cookie = await t.make.cookieFor(user);
    const guess = () => change(cookie, { currentPassword: 'a guess', newPassword });
    const answers = await Promise.all(Array.from({ length: 10 }, guess));
    expect(answers.map((res) => res.status)).toEqual(Array(10).fill(422));
    const res = await change(cookie, { currentPassword: oldPassword, newPassword }).expect(429);
    expect(res.body.code).toBe('too_many_attempts');
  });

  it('explains that an account without a password has nothing to change', async () => {
    const cookie = await t.make.cookieFor(await account(user.companyId, null));
    const res = await change(cookie, { currentPassword: 'anything', newPassword }).expect(409);
    expect(res.body.code).toBe('no_password');
  });

  it('is there for system administrators, and not for guests', async () => {
    const body = { currentPassword: oldPassword, newPassword };
    await change(await t.make.cookieFor(await account(null)), body).expect(204);
    await t.http().post('/api/app/me/password').send(body).expect(401);
  });
});
