import { api, ApiError } from '../shared/api';

/** In an object, because a test cannot replace anything on `window.location`. */
export const browser = { goTo: (url: string) => window.location.assign(url) };

/**
 * Leaves for the company's identity provider. The browser has to go there itself, but if the
 * API refused, the person would look at a page of JSON. So ask first, and only go when the
 * answer is a redirect. Going starts again with a new state, which replaces the first one.
 */
export async function startSso(email: string): Promise<void> {
  const start = `/api/app/auth/sso/start?${new URLSearchParams({ email })}`;
  try {
    await api<void>(start, { redirect: 'manual' });
  } catch (error) {
    // The routes do not exist where single sign-on is off, and "not found" helps nobody.
    if (error instanceof ApiError && error.code === 'not_found') {
      const message = 'Company SSO is not available here. Sign in with your password';
      throw new ApiError(error.status, error.code, message);
    }
    throw error;
  }
  browser.goTo(start);
}
