import type { Me } from '@crewledger/contracts';
import { can } from './me';

interface NavigationItem {
  to: string;
  label: string;
  /** For the home page. */
  about: string;
  /** What the page needs to be of any use. See docs/permissions.md. */
  permission: string;
}

/** Add a page here, and it shows up for the people who may use it. */
export const navigation: NavigationItem[] = [
  {
    to: '/people',
    label: 'People',
    about: 'Find a colleague and how to reach them.',
    permission: 'employee.read',
  },
  {
    to: '/org',
    label: 'Org chart',
    about: 'Who reports to whom today.',
    permission: 'org.read',
  },
];

export const navigationFor = (me: Me) => navigation.filter((item) => can(me, item.permission));
