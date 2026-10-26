import { useEffect, useRef } from 'react';
import { Link, NavLink, Outlet, ScrollRestoration, useLocation } from 'react-router';
import { AccountMenu } from './AccountMenu';
import { useDisclosure } from './disclosure';
import { useMe } from './me';
import { navigationFor, type NavigationItem } from './navigation';

export function Layout() {
  const me = useMe();
  const menu = useDisclosure();
  const main = useFocusOnNewPage();
  const pages = navigationFor(me);
  const settings = pages.filter((page) => page.section === 'Settings');
  const link = ({ to, label, Count }: Pick<NavigationItem, 'to' | 'label' | 'Count'>) => (
    <li key={to}>
      <NavLink to={to} end={to === '/'}>
        {label}
        {Count && <Count />}
      </NavLink>
    </li>
  );

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="site-header">
        <div className="site-header__title">
          <Link className="brand" to="/">
            Crewledger
          </Link>
          {me.company && <span className="site-header__company">{me.company.name}</span>}
        </div>
        <AccountMenu />
        <button className="button button--secondary site-header__menu" {...menu.button}>
          Menu
        </button>
      </header>
      <div className="site-body">
        {/* Always visible on a wide screen, where the menu button is not. */}
        <nav
          className={menu.open ? 'site-nav site-nav--open' : 'site-nav'}
          aria-label="Main"
          {...menu.panel}
        >
          <ul>
            {[{ to: '/', label: 'Home' }, ...pages.filter((page) => !page.section)].map(link)}
          </ul>
          {settings.length > 0 && (
            <>
              <p className="site-nav__heading" id="settings-heading">
                Settings
              </p>
              <ul aria-labelledby="settings-heading">{settings.map(link)}</ul>
            </>
          )}
        </nav>
        <div className="site-page">
          <main id="main" ref={main} tabIndex={-1}>
            <Outlet />
          </main>
          <footer className="site-footer">
            A training project. The people and the tax rules are made up.
          </footer>
        </div>
      </div>
      <ScrollRestoration />
    </>
  );
}

/**
 * The browser moves the focus to the top when it loads a page. Here only a part changes, so
 * without this someone with a keyboard stays on a link that may be gone, and a screen reader
 * says nothing. Another page of a list counts as a new page, another filter does not.
 */
function useFocusOnNewPage() {
  const { pathname, search } = useLocation();
  const cursor = new URLSearchParams(search).get('cursor');
  const shown = useRef({ pathname, cursor });
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    const before = shown.current;
    shown.current = { pathname, cursor };
    if (before.pathname === pathname) {
      if (before.cursor === cursor) return;
      // A new filter goes back to the first page. Whoever is choosing it is not done yet.
      if (main.current?.querySelector('form')?.contains(document.activeElement)) return;
    }
    // ScrollRestoration decides about scrolling, for example after going back.
    main.current?.focus({ preventScroll: true });
  }, [pathname, cursor]);
  return main;
}
