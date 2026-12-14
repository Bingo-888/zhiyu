import type { Metadata } from 'next';
import { ProjectsPanel } from './projects-panel';

export const metadata: Metadata = { title: '项目' };

export default function Projects() {
  return <ProjectsPanel />;
}
