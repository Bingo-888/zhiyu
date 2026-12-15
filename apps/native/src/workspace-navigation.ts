export type NativeWorkspaceDestination =
  | 'home'
  | 'outline'
  | 'more'
  | 'sources'
  | 'cards'
  | 'quizzes'
  | 'review'
  | 'quiz';

export type NativeWorkspaceRoute = {
  destination: NativeWorkspaceDestination;
  targetId?: string;
};

export type NativeWorkspaceStack = NativeWorkspaceRoute[];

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
  return { destination: 'more' };
}
