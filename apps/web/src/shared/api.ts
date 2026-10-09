import type { Problem } from '@crewledger/contracts';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

/** True when there is no session, or not any more. A wrong password is a 401 as well. */
export function isSignedOut(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'unauthenticated';
}

interface Options {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** `manual` takes a redirect as a yes, without following it. */
  redirect?: 'manual';
}

/** Calls our API and turns every failure into an ApiError with a message we can show. */
export async function api<T>(path: string, options: Options = {}): Promise<T> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const url = query.size > 0 ? `${path}?${query}` : path;
  const isForm = options.body instanceof FormData;

  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method ?? 'GET',
      credentials: 'same-origin',
      redirect: options.redirect,
      signal: options.signal,
      headers: {
        ...(options.body !== undefined && !isForm ? { 'content-type': 'application/json' } : {}),
        ...options.headers,
      },
      body: isForm ? (options.body as FormData) : JSON.stringify(options.body),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, 'network', 'We could not reach Crewledger. Check your connection.');
  }

  if (response.status === 204 || response.type === 'opaqueredirect') return undefined as T;
  const text = await response.text();
  const data: unknown = text ? safeParse(text) : undefined;
  if (response.ok) return data as T;

  const problem = data as Partial<Problem> | undefined;
  throw new ApiError(
    response.status,
    problem?.code ?? 'unknown',
    problem?.detail ?? 'Something went wrong. Please try again.',
    Object.fromEntries((problem?.errors ?? []).map((e) => [e.path, e.message])),
  );
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
