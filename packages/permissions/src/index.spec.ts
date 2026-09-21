import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { matrix, ROLES, scopesFor } from '.';

const document = readFileSync(join(__dirname, '../../../docs/permissions.md'), 'utf8');

describe('the permissions matrix', () => {
  it('is the same as the one in docs/permissions.md', () => {
    const rows = [...document.matchAll(/^\| `([a-z_]+\.[a-z_]+)` \|(.+)\|$/gm)];
    const documented = Object.fromEntries(
      rows.map(([, permission, cells]) => [
        permission,
        cells!.split('|').map((cell) => cell.trim()),
      ]),
    );
    expect(Object.keys(documented)).toHaveLength(rows.length);
    expect(matrix).toEqual(documented);
  });

  it('gives system administrators nothing about the people in a company', () => {
    const allowed = Object.entries(matrix)
      .filter(([, row]) => row[ROLES.indexOf('system_admin')] !== '-')
      .map(([permission]) => permission.split('.')[0]);
    expect([...new Set(allowed)].sort()).toEqual(['audit', 'company', 'user']);
  });
});

describe('scopesFor', () => {
  it('adds up the scopes of every role', () => {
    expect(scopesFor(['employee', 'manager'], 'compensation.read')).toEqual(
      new Set(['self', 'line']),
    );
  });

  it('answers with nothing when no role allows it', () => {
    expect(scopesFor(['company_admin'], 'compensation.read').size).toBe(0);
    expect(scopesFor([], 'org.read').size).toBe(0);
  });
});
