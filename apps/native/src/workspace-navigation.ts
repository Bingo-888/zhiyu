import type { SearchArrival, UnifiedSearchDestination } from '@zhiyu/storage';

export type NativeWorkspaceDestination =
  | 'home'
  | 'outline'
  | 'more'
  | 'sources'
  | 'cards'
  | 'quizzes'
  | 'review'
  | 'quiz'
  | 'excerpts';

export type NativeWorkspaceRoute = {
  destination: NativeWorkspaceDestination;
  targetId?: string;
};

export type NativeWorkspaceStack = NativeWorkspaceRoute[];

export type NativeWorkspaceLanding = {
  projectId: string;
  destination: UnifiedSearchDestination;

  arrival?: SearchArrival;
};

const LANDING_STACKS: Record<UnifiedSearchDestination, readonly NativeWorkspaceRoute[]> = {
  home: [{ destination: 'home' }],
  outline: [{ destination: 'home' }, { destination: 'outline' }],
  cards: [{ destination: 'home' }, { destination: 'more' }, { destination: 'cards' }],
  quizzes: [{ destination: 'home' }, { destination: 'more' }, { destination: 'quizzes' }],
  sources: [{ destination: 'home' }, { destination: 'more' }, { destination: 'sources' }],
  excerpts: [{ destination: 'home' }, { destination: 'more' }, { destination: 'excerpts' }],
};


export function workspaceLandingStack(
  destination: UnifiedSearchDestination,
): NativeWorkspaceStack {
  const routes = LANDING_STACKS[destination] ?? LANDING_STACKS.home;
  return routes.map((route) => ({ ...route }));
}

function sameRoute(left: NativeWorkspaceRoute, right: NativeWorkspaceRoute) {
  return left.destination === right.destination && left.targetId === right.targetId;
}

export function pushWorkspaceStack(
  stack: NativeWorkspaceStack,
  route: NativeWorkspaceRoute,
): NativeWorkspaceStack {
  const current = stack.at(-1);
  if (current && sameRoute(current, route)) return stack;
  return [...stack.slice(-31), route];
}

export function backWorkspaceStack(stack: NativeWorkspaceStack) {
  if (stack.length <= 1) return null;
  const next = stack.slice(0, -1);
  return { route: next.at(-1) as NativeWorkspaceRoute, stack: next };
}

export function parentWorkspaceRoute(
  route: NativeWorkspaceRoute,
): NativeWorkspaceRoute | null {
  if (route.destination === 'home' || route.destination === 'outline' || route.destination === 'more') {
    return null;
  }
  if (route.destination === 'quiz') return { destination: 'quizzes' };
  if (route.destination === 'review') return { destination: 'cards' };
  if (route.destination === 'excerpts') return { destination: 'more' };
  return { destination: 'more' };
}
