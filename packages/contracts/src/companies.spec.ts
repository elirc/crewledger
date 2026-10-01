import { createCompanySchema, currencySchema, timeZoneSchema, updateCompanySchema } from '.';

const accepts = (schema: { safeParse(value: unknown): { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

describe('time zones', () => {
  it.each(['America/Chicago', 'Asia/Kolkata', 'America/Argentina/Ushuaia', 'Etc/UTC'])(
    'accepts %s',
    (name) => expect(accepts(timeZoneSchema, name)).toBe(true),
  );

  it.each(['+01:00', 'EST', 'Etc/GMT+5', 'Etc/GMT-5', 'Mars/Olympus', 'america/chicago', ''])(
    'refuses "%s"',
    (name) => expect(accepts(timeZoneSchema, name)).toBe(false),
  );
});

describe('currencies', () => {
  it('have two decimal places', () => {
    expect(accepts(currencySchema, 'USD')).toBe(true);
    expect(accepts(currencySchema, 'NOK')).toBe(true);
    expect(accepts(currencySchema, 'JPY')).toBe(false);
    expect(accepts(currencySchema, 'KWD')).toBe(false);
  });

  it('exist, and are written in capitals', () => {
    expect(accepts(currencySchema, 'XQZ')).toBe(false);
    expect(accepts(currencySchema, 'usd')).toBe(false);
  });
});

describe('changing a company', () => {
  it('takes any part of the settings, but not the currency', () => {
    expect(accepts(updateCompanySchema, { weekStartsOn: 7 })).toBe(true);
    expect(accepts(updateCompanySchema, { weekStartsOn: 0 })).toBe(false);
    expect(accepts(updateCompanySchema, { name: '  ' })).toBe(false);
    expect(accepts(updateCompanySchema, { currency: 'EUR' })).toBe(false);
  });
});

describe('opening a company', () => {
  const valid = {
    slug: 'north-pier',
    name: 'North Pier',
    timeZone: 'Europe/Oslo',
    currency: 'NOK',
    admin: { email: 'ada@north-pier.example', displayName: 'Ada Berg' },
  };

  it('needs a short name that is safe in a link', () => {
    expect(accepts(createCompanySchema, valid)).toBe(true);
    for (const slug of ['North', 'north pier', '-north', 'north--pier', 'n']) {
      expect(accepts(createCompanySchema, { ...valid, slug })).toBe(false);
    }
  });
});
