import { safeNext, signInPath } from './next';

describe('where to go after signing in', () => {
  it.each(['/people', '/people?q=a%26b&status=left', '/people/petra#private', '/'])(
    'keeps %s',
    (next) => expect(safeNext(next)).toBe(next),
  );

  it.each([
    null,
    '',
    'people',
    'https://evil.example/people',
    'javascript:alert(1)',
    '//evil.example',
    '/\\evil.example',
    '/\t/evil.example',
    '/.//evil.example',
    '/people/..//evil.example',
    '/people/%2e%2e//evil.example',
    '//',
  ])('goes to the home page instead of %j', (next) => expect(safeNext(next)).toBe('/'));

  it('survives the round trip through the address of the sign-in page', () => {
    const path = signInPath({ pathname: '/people', search: '?q=a%26b', hash: '#x' });
    const params = new URLSearchParams(path.slice(path.indexOf('?')));
    expect(safeNext(params.get('next'))).toBe('/people?q=a%26b#x');
    expect(signInPath({ pathname: '/', search: '', hash: '' })).toBe('/sign-in');
  });
});
