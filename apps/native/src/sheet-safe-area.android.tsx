import { View, type ViewProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { SheetSafeAreaEdge } from './sheet-safe-area';

/** Bottom sheets keep their action row clear of the Android gesture area. */
export function SheetSafeArea({
  enabled,
  edges = ['bottom'],
  style,
  children,
  ...rest
}: ViewProps & { enabled?: boolean; edges?: readonly SheetSafeAreaEdge[] }) {
  if (!enabled) {
    return (
      <View {...rest} style={style}>
        {children}
      </View>
    );
  }
  return (
    <SafeAreaView {...rest} edges={edges} style={style}>
      {children}
    </SafeAreaView>
  );
}
