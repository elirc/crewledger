import type { RouteObject } from 'react-router';
import { Layout } from './shared/Layout';
import { NotFound, RouteError } from './shared/errors';
import { SignedIn } from './shared/me';
import { HomePage } from './home/HomePage';
import { SignInPage } from './identity/SignInPage';
import { OrgChartPage } from './org/OrgChartPage';
import { DirectoryPage } from './people/DirectoryPage';
import { ProfilePage } from './people/ProfilePage';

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
      { path: 'people/:id', element: <ProfilePage /> },
      { path: '*', element: <NotFound /> },
    ],
  },
];
