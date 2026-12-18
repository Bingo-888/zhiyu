import { View } from 'react-native';

export type NavigationGlyphKind = 'projects' | 'settings';

type NavigationGlyphProps = {
  kind: NavigationGlyphKind;
  color: string;
  size: number;
};

/**
 * Decorative line glyphs for the two primary destinations. Their paint is the
 * final semantic colour, so Android and Windows render the same foreground
 * without relying on Image tintColor. The parent pressable owns the label.
 */
export function NavigationGlyph({ kind, color, size }: NavigationGlyphProps) {
  const unit = size / 24;
  const stroke = Math.max(1.75, 2 * unit);
  const hairline = (value: number) => value * unit;

  if (kind === 'projects') {
    return (
      <View accessible={false} style={{ width: size, height: size }}>
        <View
          style={{
            position: 'absolute',
            left: hairline(3),
            top: hairline(3.5),
            width: hairline(8),
            height: hairline(4),
            borderColor: color,
            borderLeftWidth: stroke,
            borderRightWidth: stroke,
            borderTopWidth: stroke,
            borderTopLeftRadius: hairline(3),
            borderTopRightRadius: hairline(3),
          }}
        />
        <View
          style={{
            position: 'absolute',
            left: hairline(3),
            top: hairline(6),
            width: hairline(18),
            height: hairline(14),
            borderWidth: stroke,
            borderColor: color,
            borderRadius: hairline(3.5),
          }}
        />
        <View
          style={{
            position: 'absolute',
            left: hairline(9),
            top: hairline(11.5),
            width: hairline(6),
            height: hairline(4),
            borderColor: color,
            borderLeftWidth: stroke,
            borderBottomWidth: stroke,
            borderBottomLeftRadius: hairline(4),
            transform: [{ rotate: '-45deg' }],
          }}
        />
      </View>
    );
  }

  const line = (left: number, top: number, width: number) => (
    <View
      style={{
        position: 'absolute',
        left: hairline(left),
        top: hairline(top),
        width: hairline(width),
        height: stroke,
        borderRadius: stroke,
        backgroundColor: color,
      }}
    />
  );
  const knob = (left: number, top: number) => (
    <View
      style={{
        position: 'absolute',
        left: hairline(left),
        top: hairline(top),
        width: hairline(6.5),
        height: hairline(6.5),
        borderRadius: hairline(3.25),
        borderWidth: stroke,
        borderColor: color,
      }}
    />
  );

  return (
    <View accessible={false} style={{ width: size, height: size }}>
      {line(3, 6, 8.75)}
      {knob(11.75, 3.75)}
      {line(17.75, 6, 3.25)}
      {line(3, 15.5, 2.25)}
      {knob(5.25, 13.25)}
      {line(11.75, 15.5, 9.25)}
    </View>
  );
}
