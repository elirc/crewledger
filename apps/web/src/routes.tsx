import type { RouteObject } from 'react-router';
import { Layout } from './shared/Layout';
import { NotFound, RouteError } from './shared/errors';
import { HomePage } from './home/HomePage';
import { OrgChartPage } from './org/OrgChartPage';
import { DirectoryPage } from './people/DirectoryPage';
import { ProfilePage } from './people/ProfilePage';

/** Pages of one area live in one folder. Large areas are loaded on demand with `lazy`. */
export const routes: RouteObject[] = [
  {
    element: <Layout />,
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
