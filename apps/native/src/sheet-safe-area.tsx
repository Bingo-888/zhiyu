import { View, type ViewProps } from 'react-native';

/** Windows/desktop has no bottom gesture inset; keep a plain layout wrapper. */
export function SheetSafeArea({
  enabled: _enabled,
  ...rest
}: ViewProps & { enabled?: boolean }) {
  return <View {...rest} />;
}
