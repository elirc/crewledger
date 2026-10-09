import { api, ApiError } from '../shared/api';

/** In an object, because a test cannot replace anything on `window.location`. */
export const browser = { goTo: (url: string) => window.location.assign(url) };

const NOT_HERE = 'Company SSO is not available here. Sign in with your password';

const refusals = new Map([
  ['not_found', NOT_HERE],
  ['sso_not_set_up', 'Company SSO is not set up for this address. Sign in with your password'],
  ['sso_no_account', 'There is no active account for this address. Ask your HR team'],
  ['sso_expired', 'This sign-in took too long or was already used. Start again'],
]);

/**
 * On the way back the API can only refuse with a code in the address, as `?sso=`. The words
 * are ours, because anyone can send a link to this page with any text in it.
 */
export const ssoRefusal = (code: string): string =>
  refusals.get(code) ?? 'Company SSO did not work. Try again, or sign in with your password';

/**
 * Leaves for the company's identity provider. The browser has to go there itself, but then a
 * refusal would load this page again, without the address someone typed. So ask first, and
 * only go when the answer is a redirect. Going starts again with a new state, which replaces
 * the first one.
 */
export async function startSso(email: string): Promise<void> {
  const start = `/api/app/auth/sso/start?${new URLSearchParams({ email })}`;
  try {
    await api<void>(start, { redirect: 'manual' });
  } catch (error) {
    // The routes do not exist where single sign-on is off, and "not found" helps nobody.
    if (error instanceof ApiError && error.code === 'not_found') {
      throw new ApiError(error.status, error.code, NOT_HERE);
    }
    throw error;
  }
  browser.goTo(start);
}
