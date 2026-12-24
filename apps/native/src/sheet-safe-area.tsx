import { View, type ViewProps } from 'react-native';

export type SheetSafeAreaEdge = 'top' | 'right' | 'bottom' | 'left';


export function SheetSafeArea({
  enabled: _enabled,
  edges: _edges,
  ...rest
}: ViewProps & { enabled?: boolean; edges?: readonly SheetSafeAreaEdge[] }) {
  return <View {...rest} />;
}
