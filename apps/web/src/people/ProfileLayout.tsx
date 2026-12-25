import type { EmployeeProfile } from '@crewledger/contracts';
import { useQuery } from '@tanstack/react-query';
import { Outlet, useOutletContext, useParams } from 'react-router';
import { api, ApiError } from '../shared/api';
import { NotFound } from '../shared/errors';
import { can, useMe } from '../shared/me';
import { ErrorMessage, Loading, PageHeader, Tabs } from '../shared/ui';
import { EndEmployment } from './EndEmployment';
import { asOfQuery } from './queries';

/** Everything about one person: who it is, and a tab for each part. */
export function ProfileLayout() {
  const { id = '' } = useParams();
  const profile = useQuery({
    queryKey: ['employees', id],
    queryFn: ({ signal }) => api<EmployeeProfile>(`/api/app/employees/${id}`, { signal }),
  });
  if (profile.isPending) return <Loading />;
  if (profile.isLoadingError) {
    // 422 is an address that does not even look like an ID.
    return profile.error instanceof ApiError && [404, 422].includes(profile.error.status) ? (
      <NotFound />
    ) : (
      <ErrorMessage error={profile.error} retry={() => void profile.refetch()} />
    );
  }
  return (
    <>
      {/* Loading it again failed. What we have stays, and so does a form that is open. */}
      {profile.isError && (
        <ErrorMessage error={profile.error} retry={() => void profile.refetch()} />
      )}
      {/* The key closes what is open when a link leads to another person. */}
      <Person key={profile.data.id} person={profile.data} />
    </>
  );
}

function Person({ person }: { person: EmployeeProfile }) {
  const me = useMe();
  const now = useQuery(asOfQuery(person.id, me.today ?? ''));
  // For somebody else, it takes the same as changing their contact details: HR for the
  // departments they look after, and company admins.
  const seesDocuments = person.isSelf ? can(me, 'document.read') : person.canUpdateContact;
  const base = `/people/${person.id}`;
  const tabs = [
    { to: base, label: 'Profile' },
    { to: `${base}/job`, label: 'Job' },
    { to: `${base}/manager`, label: 'Manager' },
  ];
  // The API leaves pay out for people who may not see it. It is null for someone who has none.
  if (now.data?.compensation !== undefined) tabs.push({ to: `${base}/pay`, label: 'Pay' });
  if (seesDocuments) tabs.push({ to: `${base}/documents`, label: 'Documents' });
  return (
    <>
      <PageHeader
        title={`${person.firstName} ${person.lastName}`}
        lead={[person.positionTitle, person.departmentName].filter(Boolean).join(', ')}
      >
        <EndEmployment person={person} />
      </PageHeader>
      <Tabs label={`About ${person.firstName} ${person.lastName}`} tabs={tabs} />
      <Outlet context={person} />
    </>
  );
}

/** The person that the tabs are about. */
export const usePerson = () => useOutletContext<EmployeeProfile>();
