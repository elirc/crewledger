import type { Me } from '@crewledger/contracts';
import { can } from './me';

interface NavigationItem {
  to: string;
  label: string;
  /** For the home page. */
  about: string;
  /** What the page needs to be of any use. See docs/permissions.md. */
  permission: string;
  section?: 'Settings';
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
  {
    to: '/settings/company',
    label: 'Company',
    about: 'Its name, time zone and public holidays.',
    permission: 'company.update',
    section: 'Settings',
  },
  {
    to: '/settings/users',
    label: 'Users',
    about: 'Who can sign in, and who looks after people and pay.',
    permission: 'user.read',
    section: 'Settings',
  },
  {
    to: '/settings/departments',
    label: 'Departments',
    about: 'How the company is organised, and which positions there are.',
    permission: 'org.update',
    section: 'Settings',
  },
];

export const navigationFor = (me: Me) => navigation.filter((item) => can(me, item.permission));
