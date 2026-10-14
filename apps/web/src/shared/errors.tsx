import { Link } from 'react-router';
import { PageHeader } from './ui';

export function NotFound() {
  return (
    <>
      <PageHeader title="We could not find that page" />
      <p>
        <Link to="/">Go to the home page</Link>
      </p>
    </>
  );
}

export function RouteError() {
  return (
    <main className="container">
      <PageHeader title="This page did not load" />
      <p>
        <a href="/">Go to the home page</a>
      </p>
    </main>
  );
}
