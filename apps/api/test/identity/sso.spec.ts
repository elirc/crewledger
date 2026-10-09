import { loadEnv } from '@crewledger/config';
import type { User } from '@crewledger/db';
import { ENV, type Env } from '../../src/platform/env';
import { RedisService } from '../../src/platform/redis.service';
import { hashToken, SessionMiddleware } from '../../src/platform/session';
import { startApp, type TestApp } from '../app';

const base = '/api/app/auth/sso';

describe('single sign-on through the mock identity provider', () => {
  let t: TestApp;
  let companyId: string;
  let user: User;

  beforeAll(async () => {
    t = await startApp();
  });
  beforeEach(async () => {
    await t.reset();
    companyId = (await t.make.company()).id;
    await t.prisma.ssoConnection.create({
      data: {
        companyId,
        issuer: 'https://login.fernhill.example',
        emailDomain: 'fernhill.example',
      },
    });
    user = await account(companyId, 'petra.vance@fernhill.example');
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => t.stop());

  const account = async (company: string | null, email: string) => {
    const { id } = await t.make.user(company, { roles: company ? [] : ['system_admin'] });
    return t.prisma.user.update({ where: { id }, data: { email } });
  };
  const cookiesOf = (res: { headers: Record<string, unknown> }) =>
    (res.headers['set-cookie'] as string[] | undefined) ?? [];

  /** What a browser does first: it follows the link and keeps the cookie. */
  const start = async (email = user.email) => {
    const res = await t.http().get(`${base}/start`).query({ email }).expect(302);
    const url = new URL(res.headers.location!);
    return { url, state: url.searchParams.get('state')!, cookie: cookiesOf(res)[0]! };
  };
  /** The form on the page of the identity provider. */
  const finish = (state: string, cookie: string, email = user.email) =>
    t
      .http()
      .post(`${base}/callback`)
      .set('origin', 'http://localhost:5180')
      .set('cookie', cookie.split(';')[0]!)
      .type('form')
      .send({ state, email });
  const sessions = () => t.prisma.session.count({ where: { revokedAt: null } });

  it('signs in the matching account and returns to the web app', async () => {
    const { url, state, cookie } = await start('Petra.Vance@Fernhill.example');
    expect(url.origin + url.pathname).toBe(`http://localhost:5180${base}/mock`);
    expect(cookie).toContain(`Path=${base}`);
    expect(cookie).toContain('HttpOnly');

    const page = await t.http().get(`${base}/mock${url.search}`).expect(200);
    expect(page.headers['content-type']).toContain('text/html');
    expect(page.text).toContain('https://login.fernhill.example');
    expect(page.text).toContain('value="petra.vance@fernhill.example"');

    const res = await finish(state, cookie).expect(303);
    expect(res.headers.location).toBe('http://localhost:5180/');
    const session = cookiesOf(res).find((value) => value.startsWith('cl_session='))!;
    expect(session).toContain('HttpOnly');
    const token = /cl_session=([^;]+)/.exec(session)![1]!;
    expect(await t.app.get(SessionMiddleware).resolve(token)).toMatchObject({
      type: 'user',
      userId: user.id,
      companyId,
    });
  });

  it('accepts a state once, for ten minutes', async () => {
    const { state, cookie } = await start();
    const left = await t.app.get(RedisService).client.ttl(`sso:${hashToken(state)}`);
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThanOrEqual(600);
    await finish(state, cookie).expect(303);
    const res = await finish(state, cookie).expect(401);
    expect(res.body.code).toBe('sso_expired');
    expect(await sessions()).toBe(1);
  });

  it('refuses to finish a sign-in that another browser started', async () => {
    const attacker = await start();
    const victim = await start();
    await finish(attacker.state, victim.cookie).expect(401);
    await finish(attacker.state, 'other=1').expect(401);
    expect(await sessions()).toBe(0);
  });

  it('refuses a state that we never gave out', async () => {
    const state = 'x'.repeat(43);
    await finish(state, `cl_sso_state=${state}`).expect(401);
    await t.http().get(`${base}/mock`).query({ state }).expect(401);
  });

  it('refuses everyone without an active account, and creates none', async () => {
    const other = await t.make.company();
    const suspended = await t.make.company({ status: 'suspended' });
    await t.prisma.ssoConnection.create({
      data: {
        companyId: suspended.id,
        issuer: 'https://login.closed.example',
        emailDomain: 'closed.example',
      },
    });
    const disabled = await account(companyId, 'luis.amado@fernhill.example');
    await t.prisma.user.update({ where: { id: disabled.id }, data: { disabledAt: new Date() } });
    const refused = {
      'no account': 'nobody@fernhill.example',
      'disabled account': disabled.email,
      'account of another company': (await account(other.id, 'eve@fernhill.example')).email,
      'system administrator': (await account(null, 'support@fernhill.example')).email,
      'address of another domain': (await account(companyId, 'temp@agency.example')).email,
      'suspended company': (await account(suspended.id, 'ada@closed.example')).email,
    };
    const before = await t.prisma.user.count();
    for (const [reason, email] of Object.entries(refused)) {
      const { state, cookie } = await start(
        reason === 'suspended company' ? email : 'anyone@fernhill.example',
      );
      const res = await finish(state, cookie, email);
      expect({ reason, status: res.status, code: res.body.code }).toEqual({
        reason,
        status: 403,
        code: 'sso_no_account',
      });
    }
    expect(await t.prisma.user.count()).toBe(before);
    expect(await sessions()).toBe(0);
  });

  it('starts only for a domain with an enabled connection', async () => {
    const at = (email: string) => t.http().get(`${base}/start`).query({ email });
    expect((await at('a@elsewhere.example').expect(404)).body.code).toBe('sso_not_set_up');
    await at('a@sub.fernhill.example').expect(404);

    const { state, cookie } = await start();
    await t.prisma.ssoConnection.updateMany({ data: { enabled: false } });
    await at(user.email).expect(404);
    await finish(state, cookie).expect(401);
  });

  it('sends a browser back to the sign-in page with the reason', async () => {
    const accept = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';
    const page = (code: string) => `http://localhost:5180/sign-in?sso=${code}`;

    const { state, cookie } = await start();
    const stranger = finish(state, cookie, 'nobody@fernhill.example').set('accept', accept);
    expect((await stranger.expect(303)).headers.location).toBe(page('sso_no_account'));
    const again = finish(state, cookie).set('accept', accept);
    expect((await again.expect(303)).headers.location).toBe(page('sso_expired'));

    const elsewhere = t.http().get(`${base}/start`).query({ email: 'a@elsewhere.example' });
    const res = await elsewhere.set('accept', accept).expect(303);
    expect(res.headers.location).toBe(page('sso_not_set_up'));
    expect(await sessions()).toBe(0);
  });

  it('does not put text from the link into the page as HTML', async () => {
    const { state } = await start();
    const hint = '"><script>alert(1)</script>';
    const res = await t.http().get(`${base}/mock`).query({ state, login_hint: hint }).expect(200);
    expect(res.text).not.toContain('<script>');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
  });

  it.each([
    ['in production', { NODE_ENV: 'production' }],
    ['when nobody switched the mock on', { SSO_MOCK: undefined }],
  ])('is closed at every step %s', async (_when, setting) => {
    const { state, cookie } = await start();
    // Read from the environment again, so that this covers the default as well.
    const env = loadEnv({ ...process.env, ...setting });
    jest.replaceProperty(t.app.get<Env>(ENV), 'NODE_ENV', env.NODE_ENV);
    jest.replaceProperty(t.app.get<Env>(ENV), 'SSO_MOCK', env.SSO_MOCK);
    await t.http().get(`${base}/start`).query({ email: user.email }).expect(404);
    await t.http().get(`${base}/mock`).query({ state }).expect(404);
    await finish(state, cookie).expect(404);
    expect(await sessions()).toBe(0);
  });
});
