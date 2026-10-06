import { Link } from 'react-router';
import { formatDay } from '../shared/dates';
import { useMe } from '../shared/me';
import { navigationFor } from '../shared/navigation';
import { EmptyState, PageHeader } from '../shared/ui';

export function HomePage() {
  const me = useMe();
  return (
    <>
      <PageHeader
        title={`Hello, ${me.user.displayName}`}
        lead={me.company && me.today && `${me.company.name}, ${formatDay(me.today)}`}
      />
      {me.company ? (
        <ul className="cards">
          {navigationFor(me).map((item) => (
            <li key={item.to}>
              <Link to={item.to}>{item.label}</Link>
              <p className="muted">{item.about}</p>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="Nothing here yet for platform administrators">
          <p>
            Opening and suspending companies works through the API. You do not see the people in
            them, on purpose.
          </p>
        </EmptyState>
      )}
    </>
  );
}
