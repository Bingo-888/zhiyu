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
  /** 统一检索的一次性条目抵达；项目结果没有它，且它永不写入 routeStack。 */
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

/** 统一检索结果只落到已有项目页：沿既有父链生成一次性初始路由栈，不新建路由。 */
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
