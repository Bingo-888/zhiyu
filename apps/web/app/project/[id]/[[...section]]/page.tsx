import { notFound, redirect } from 'next/navigation';
import {
  parseProjectPath,
  projectPath,
  restoreProjectRoute,
} from '../../../lib/project-route';
import { arrivalForDestination } from '../../../lib/search-arrival';
import { ProjectPage } from '../../project-page';

export default async function ProjectWorkspacePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; section?: string[] }>;
  searchParams: Promise<{ focus?: string | string[] }>;
}) {
  const [{ id, section = [] }, query] = await Promise.all([params, searchParams]);
  const pathname = `/project/${[id, ...section].map(encodeURIComponent).join('/')}`;
  const route = parseProjectPath(pathname);
  if (!route) notFound();
  if (route.destination === 'review') redirect(projectPath(id, 'cards'));
  const initialRoute = restoreProjectRoute(route);
  return (
    <ProjectPage
      projectId={id}
      initialRoute={initialRoute}
      initialArrival={arrivalForDestination(query.focus, initialRoute.destination)}
    />
  );
}
