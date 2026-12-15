export type ProjectDestination =
  | 'home'
  | 'outline'
  | 'more'
  | 'sources'
  | 'cards'
  | 'quizzes'
  | 'review'
  | 'quiz';

export type ProjectTab = 'home' | 'outline' | 'more';

export type ProjectRoute = {
  projectId: string;
  destination: ProjectDestination;
  targetId?: string;
  tab: ProjectTab;
  depth: number;
  parentPath: string | null;
};

const segmentsByDestination: Partial<Record<ProjectDestination, readonly string[]>> = {
  outline: ['outline'],
  more: ['more'],
  sources: ['sources'],
  cards: ['cards'],
  quizzes: ['quizzes'],
  review: ['review'],
  quiz: ['quizzes'],
};

function segment(value: string) {
  return encodeURIComponent(value);
}

export function projectPath(
  projectId: string,
  destination: ProjectDestination,
  targetId?: string,
) {
  const suffix = segmentsByDestination[destination] ?? [];
  const target =
    destination === 'quiz' || destination === 'review' ? targetId : undefined;
  return [
    '',
    'project',
    segment(projectId),
    ...suffix,
    ...(target ? [segment(target)] : []),
  ].join('/');
}

export function parseProjectPath(pathname: string): ProjectRoute | null {
  const raw = pathname.split('?')[0]?.split('#')[0] ?? '';
  const parts = raw.split('/').filter(Boolean);
  if (parts[0] !== 'project' || !parts[1]) return null;
  let projectId: string;
  try {
    projectId = decodeURIComponent(parts[1]);
  } catch {
    return null;
  }
  if (!projectId) return null;

  const rest = parts.slice(2);
  let destination: ProjectDestination;
  let targetId: string | undefined;
  if (rest.length === 0) destination = 'home';
  else if (rest.length === 1 && rest[0] === 'outline') destination = 'outline';
  else if (rest.length === 1 && rest[0] === 'more') destination = 'more';
  else if (rest.length === 1 && rest[0] === 'sources') destination = 'sources';
  else if (rest.length === 1 && rest[0] === 'cards') destination = 'cards';
  else if (rest.length === 1 && rest[0] === 'quizzes') destination = 'quizzes';
  else if (rest.length === 1 && rest[0] === 'review') destination = 'review';
  else if (rest[0] === 'review' && rest.length === 2) {
    destination = 'review';
    try {
      targetId = decodeURIComponent(rest[1]);
    } catch {
      return null;
    }
  } else if (rest[0] === 'quizzes' && rest.length === 2) {
    destination = 'quiz';
    try {
      targetId = decodeURIComponent(rest[1]);
    } catch {
      return null;
    }
  } else {
    return null;
  }
  if ((destination === 'quiz' || (destination === 'review' && rest.length === 2)) && !targetId) {
    return null;
  }

  const tab: ProjectTab =
    destination === 'home' ? 'home' : destination === 'outline' ? 'outline' : 'more';
  const depth =
    destination === 'quiz' || (destination === 'review' && targetId)
      ? 3
      : ['sources', 'cards', 'quizzes', 'review'].includes(destination)
        ? 2
        : 1;
  const parentPath =
    destination === 'quiz'
      ? projectPath(projectId, 'quizzes')
      : destination === 'review'
        ? projectPath(projectId, 'cards')
        : ['sources', 'cards', 'quizzes'].includes(destination)
          ? projectPath(projectId, 'more')
          : null;
  return { projectId, destination, targetId, tab, depth, parentPath };
}
