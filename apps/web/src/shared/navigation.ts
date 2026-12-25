import type { Me } from '@crewledger/contracts';
import type { ComponentType } from 'react';
import { WaitingCount } from '../approvals/WaitingCount';
import { can } from './me';

export interface NavigationItem {
  to: string;
  label: string;
  /** For the home page. */
  about: string;
  /** What the page needs to be of any use. See docs/permissions.md. */
  permission: string;
  /** Comes after the label, for a page where something can wait for the reader. */
  Count?: ComponentType;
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
    to: '/approvals',
    label: 'Approvals',
    about: 'What waits for your answer, and what became of your own requests.',
    // Everyone who works here. Who decides does not come from a role, so nobody can tell before.
    permission: 'company.read',
    Count: WaitingCount,
  },
  {
    to: '/checklists',
    label: 'Checklists',
    about: 'What there is to do around a first or a last day.',
    permission: 'checklist.read',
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
  {
    to: '/settings/audit',
    label: 'Audit log',
    about: 'Who changed what, and when.',
    permission: 'audit.read',
    section: 'Settings',
  },
];

export const navigationFor = (me: Me) => navigation.filter((item) => can(me, item.permission));
