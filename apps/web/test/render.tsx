import type { Me } from '@crewledger/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';
import { PERMISSIONS, scopesFor, type Role } from '../../../packages/permissions/src';
import { routes } from '../src/routes';
import { createQueryClient } from '../src/shared/query-client';

/** What the API says about someone with these roles, worked out from the real matrix. */
export function meAs(...roles: Role[]): Me {
  const isSystem = roles.includes('system_admin');
  const permissions: Me['permissions'] = {};
  for (const name of PERMISSIONS) {
    const scopes = [...scopesFor(roles, name)];
    if (scopes.length > 0) permissions[name] = scopes;
  }
  return {
    user: { id: 'user-petra', email: 'petra.vance@fernhill.example', displayName: 'Petra Vance' },
    company: isSystem
      ? null
      : { id: 'fernhill', name: 'Fernhill Foods', currency: 'USD', timeZone: 'America/Chicago' },
    employeeId: isSystem ? null : 'petra',
    roles,
    today: isSystem ? null : '2026-10-09',
    permissions,
  };
}

/** Pass other routes to try out a shared component inside a router. */
export function renderRoute(path: string, table: RouteObject[] = routes) {
  const router = createMemoryRouter(table, { initialEntries: [path] });
  const view = render(
    <QueryClientProvider client={createQueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...view, router };
}

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
  headers: Record<string, string>;
}
type Reply = { status: number; body?: unknown };

/** What fetch makes of a redirect that it was told not to follow. */
export const redirected: Reply = { status: 0 };

/** Someone comes back to this tab from another one. */
export const comeBack = () => window.dispatchEvent(new Event('visibilitychange'));

/** Someone comes back from another window. This one was visible all the time. */
export const changeWindow = () => window.dispatchEvent(new Event('focus'));

/** What the frame around every page asks for: who is signed in, and what waits for them. */
const everyPage: Record<string, unknown> = {
  'GET /api/app/me': meAs('employee'),
  'GET /api/app/approvals': { items: [], nextCursor: null },
};

/**
 * Answers fetch from a table such as { 'GET /api/app/me': {...} }. A function receives
 * the call and returns a status and a body. Anything not listed fails the test loudly.
 *
 * A table that does not say who is signed in gets an employee, and nothing waits for them.
 * Those calls are left out of the list, so tests that count calls only see their own.
 */
export function mockApi(table: Record<string, unknown | ((call: Call) => Reply)>): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input, 'http://localhost');
    const call: Call = {
      method: init.method ?? 'GET',
      path: url.pathname,
      query: url.searchParams,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body,
      headers: (init.headers ?? {}) as Record<string, string>,
    };
    const route = `${call.method} ${call.path}`;
    if (route in table || !(route in everyPage)) calls.push(call);
    const entry = table[route] ?? everyPage[route];
    if (entry === undefined) throw new Error(`No mock for ${route}`);
    const reply: Reply =
      typeof entry === 'function'
        ? (entry as (c: Call) => Reply)(call)
        : { status: 200, body: entry };
    return {
      ok: reply.status >= 200 && reply.status < 300,
      status: reply.status,
      type: reply === redirected ? 'opaqueredirect' : 'basic',
      text: async () => (reply.body === undefined ? '' : JSON.stringify(reply.body)),
    } as Response;
  }) as typeof fetch;
  return calls;
}
