import { View, type ViewProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

/** Bottom sheets keep their action row clear of the Android gesture area. */
export function SheetSafeArea({
  enabled,
  style,
  children,
  ...rest
}: ViewProps & { enabled?: boolean }) {
  if (!enabled) {
    return (
      <View {...rest} style={style}>
        {children}
      </View>
    );
  }
  return (
    <SafeAreaView {...rest} edges={['bottom']} style={style}>
      {children}
    </SafeAreaView>
  );
}
