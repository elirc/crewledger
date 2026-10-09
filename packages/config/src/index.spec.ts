import { loadEnv } from '.';

const valid = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/x',
  REDIS_URL: 'redis://localhost:6379',
  ACCOUNTING_WEBHOOK_SECRET: 'local-webhook-secret',
};

describe('loadEnv', () => {
  it('applies defaults and converts numbers', () => {
    expect(loadEnv({ ...valid, API_PORT: '4999' })).toMatchObject({
      API_PORT: 4999,
      NODE_ENV: 'development',
      SSO_MOCK: 'off',
    });
  });

  it('lists every problem at once, without printing values', () => {
    const load = () => loadEnv({ DATABASE_URL: 'not a url', ACCOUNTING_WEBHOOK_SECRET: 'short' });
    expect(load).toThrow(/DATABASE_URL[\s\S]*REDIS_URL[\s\S]*ACCOUNTING_WEBHOOK_SECRET/);
    expect(load).not.toThrow(/not a url/);
  });
});
