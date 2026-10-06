import type { Location } from 'react-router';

/** The sign-in page, which brings people back to where they were going. */
export function signInPath({
  pathname,
  search,
  hash,
}: Pick<Location, 'pathname' | 'search' | 'hash'>) {
  const here = pathname + search + hash;
  return here === '/' ? '/sign-in' : `/sign-in?${new URLSearchParams({ next: here })}`;
}

const HERE = 'http://here.invalid';

/**
 * Where to go after signing in. Anyone can send a link with `next` in it, so it must never
 * lead to another site. Let the URL parser decide what that is: browsers read `/\evil.example`
 * and `/<tab>/evil.example` as another host too.
 */
export function safeNext(next: string | null): string {
  if (!next?.startsWith('/') || !URL.canParse(next, HERE)) return '/';
  const { origin, pathname, search, hash } = new URL(next, HERE);
  // `/.//evil.example` stays on this host here, but the path that is left would not.
  if (origin !== HERE || pathname.startsWith('//')) return '/';
  return pathname + search + hash;
}
