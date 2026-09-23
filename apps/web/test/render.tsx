import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { routes } from '../src/routes';
import { createQueryClient } from '../src/shared/query-client';

export function renderRoute(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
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

/**
 * Answers fetch from a table such as { 'GET /api/app/me': {...} }. A function receives
 * the call and returns a status and a body. Anything not listed fails the test loudly.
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
    calls.push(call);
    const entry = table[`${call.method} ${call.path}`];
    if (entry === undefined) throw new Error(`No mock for ${call.method} ${call.path}`);
    const reply: Reply =
      typeof entry === 'function'
        ? (entry as (c: Call) => Reply)(call)
        : { status: 200, body: entry };
    return {
      ok: reply.status < 400,
      status: reply.status,
      text: async () => (reply.body === undefined ? '' : JSON.stringify(reply.body)),
    } as Response;
  }) as typeof fetch;
  return calls;
}
