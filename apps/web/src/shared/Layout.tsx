import { Link, Outlet, ScrollRestoration } from 'react-router';

export function Layout() {
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="site-header">
        <div className="container site-header__row">
          <Link className="brand" to="/">
            Crewledger
          </Link>
          <nav className="site-nav" aria-label="Main">
            <Link to="/people">People</Link>
            <Link to="/org">Org chart</Link>
          </nav>
        </div>
      </header>
      <main id="main" className="container">
        <Outlet />
      </main>
      <footer className="site-footer">
        <div className="container">
          A training project. The people and the tax rules are made up.
        </div>
      </footer>
      <ScrollRestoration />
    </>
  );
}
