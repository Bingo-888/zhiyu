import { View, type ViewProps } from 'react-native';

export type SheetSafeAreaEdge = 'top' | 'right' | 'bottom' | 'left';

/** Windows/desktop has no bottom gesture inset; keep a plain layout wrapper. */
export function SheetSafeArea({
  enabled: _enabled,
  edges: _edges,
  ...rest
}: ViewProps & { enabled?: boolean; edges?: readonly SheetSafeAreaEdge[] }) {
  return <View {...rest} />;
}
