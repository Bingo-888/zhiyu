import { notFound } from 'next/navigation';
import { parseProjectPath } from '../../../lib/project-route';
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
  return <ProjectPage projectId={id} initialRoute={route} />;
}
