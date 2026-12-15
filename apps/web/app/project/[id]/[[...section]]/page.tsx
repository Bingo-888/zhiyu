import { notFound, redirect } from 'next/navigation';
import {
  parseProjectPath,
  projectPath,
  restoreProjectRoute,
} from '../../../lib/project-route';
import { ProjectPage } from '../../project-page';

export default async function ProjectWorkspacePage({
  params,
}: {
  params: Promise<{ id: string; section?: string[] }>;
}) {
  const { id, section = [] } = await params;
  const pathname = `/project/${[id, ...section].map(encodeURIComponent).join('/')}`;
  const route = parseProjectPath(pathname);
  if (!route) notFound();
  if (route.destination === 'review') redirect(projectPath(id, 'cards'));
  return <ProjectPage projectId={id} initialRoute={restoreProjectRoute(route)} />;
}
