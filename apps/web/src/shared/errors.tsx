import { Link } from 'react-router';
import { EmptyState } from './ui';

export function NotFound() {
  return (
    <EmptyState title="We could not find that page">
      <p>
        <Link to="/">Go to the home page</Link>
      </p>
    </EmptyState>
  );
}

export function RouteError() {
  return (
    <main className="container">
      <EmptyState title="This page did not load">
        <p>
          <a href="/">Go to the home page</a>
        </p>
      </EmptyState>
    </main>
  );
}
