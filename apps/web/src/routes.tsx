import { Outlet, type RouteObject } from 'react-router';
import { Layout } from './shared/Layout';
import { Allowed } from './shared/Allowed';
import { NotFound, RouteError } from './shared/errors';
import { SignedIn } from './shared/me';
import { HomePage } from './home/HomePage';
import { SignInPage } from './identity/SignInPage';
import { OrgChartPage } from './org/OrgChartPage';
import { DirectoryPage } from './people/DirectoryPage';
import { HirePage } from './people/HirePage';
import { JobPage } from './people/JobPage';
import { ManagerPage } from './people/ManagerPage';
import { PayPage } from './people/PayPage';
import { ProfileLayout } from './people/ProfileLayout';
import { ProfilePage } from './people/ProfilePage';
import { CompanyPage } from './settings/CompanyPage';
import { DepartmentsPage } from './settings/DepartmentsPage';
import { PositionsPage } from './settings/PositionsPage';
import { UsersPage } from './settings/UsersPage';

/** Pages of one area live in one folder. Large areas are loaded on demand with `lazy`. */
export const routes: RouteObject[] = [
  { path: 'sign-in', element: <SignInPage />, errorElement: <RouteError /> },
  {
    element: (
      <SignedIn>
        <Layout />
      </SignedIn>
    ),
    errorElement: <RouteError />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'org', element: <OrgChartPage /> },
      { path: 'people', element: <DirectoryPage /> },
      {
        path: 'people/new',
        element: (
          <Allowed permission="employee.hire">
            <HirePage />
          </Allowed>
        ),
      },
      {
        path: 'people/:id',
        element: <ProfileLayout />,
        children: [
          { index: true, element: <ProfilePage /> },
          { path: 'job', element: <JobPage /> },
          { path: 'manager', element: <ManagerPage /> },
          { path: 'pay', element: <PayPage /> },
        ],
      },
      {
        path: 'settings/company',
        element: (
          <Allowed page="/settings/company">
            <CompanyPage />
          </Allowed>
        ),
      },
      {
        path: 'settings/users',
        element: (
          <Allowed page="/settings/users">
            <UsersPage />
          </Allowed>
        ),
      },
      {
        path: 'settings/departments',
        element: (
          <Allowed page="/settings/departments">
            <Outlet />
          </Allowed>
        ),
        children: [
          { index: true, element: <DepartmentsPage /> },
          { path: 'positions', element: <PositionsPage /> },
        ],
      },
      { path: '*', element: <NotFound /> },
    ],
  },
];
