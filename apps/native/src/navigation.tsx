import { Image, StyleSheet, Text, View, type ImageSourcePropType } from 'react-native';
import brandIcon from '../assets/icons/brand.png';
import projectsIcon from '../assets/icons/projects.png';
import settingsIcon from '../assets/icons/settings.png';
import {
  layout,
  navigationLayout,
  space,
  styleTokens,
  typography,
  type DesignMotion,
  type DesignStyle,
  type NavigationPlatform,
  type NavigationSkeleton,
} from '@zhiyu/design';
import { FeedbackPressable } from './feedback';
import type { ThemeColors } from './theme';

export type NativePage = '项目' | '设置';

const items: ReadonlyArray<{ page: NativePage; label: string; icon: ImageSourcePropType }> = [
  { page: '项目', label: '项目', icon: projectsIcon },
  { page: '设置', label: '设置', icon: settingsIcon },
];

export type NativeNavigationLayout = {
  readonly skeleton: NavigationSkeleton;
  readonly width: number;
  readonly expanded: boolean;
};

export function nativeNavigationLayout(platform: NavigationPlatform, width: number): NativeNavigationLayout {
  const result = navigationLayout(platform, width);
  return { skeleton: result.skeleton, width: result.width, expanded: result.expanded };
}

type BrandProps = {
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  colors: ThemeColors;
  variant: 'expanded' | 'rail' | 'compact' | 'bar';
  onPress: () => void;
};

/** Brand entry built from the bundled application icon plus the 知屿 wordmark. */
export function NativeBrand({ appearanceStyle, motion, colors, variant, onPress }: BrandProps) {
  const showWordmark = variant !== 'compact';
  const iconSize = variant === 'bar' ? 28 : variant === 'rail' ? 36 : 32;
  const contentDirection = variant === 'rail' ? 'column' : 'row';
  return (
    <FeedbackPressable
      feedbackStyle={appearanceStyle}
      motion={motion}
      rippleColor={colors.ripple}
      accessibilityRole="button"
      accessibilityLabel="知屿"
      accessibilityHint="回到项目"
      onPress={onPress}
      onAccessibilityTap={onPress}
      style={[
        brandStyles.base,
        variant === 'bar' && brandStyles.bar,
        variant === 'rail' && brandStyles.rail,
        variant === 'compact' && brandStyles.compact,
        {
          backgroundColor: variant === 'bar' ? colors.canvas : colors.nav,
          borderRadius: variant === 'bar' ? 0 : styleTokens[appearanceStyle].radii.control,
        },
      ]}
      contentStyle={[brandStyles.content, { flexDirection: contentDirection }]}
    >
      <Image source={brandIcon} style={{ width: iconSize, height: iconSize, borderRadius: styleTokens[appearanceStyle].radii.inset / 2 }} />
      {showWordmark && (
        <Text style={[brandStyles.wordmark, { color: colors.ink, fontSize: typography.cardTitle.size }]}>知屿</Text>
      )}
    </FeedbackPressable>
  );
}

const brandStyles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: layout.navigation.minTarget,
    padding: space.xs,
    borderRadius: styleTokens.md3.radii.control,
  },
  bar: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    alignSelf: 'stretch',
    minHeight: 56,
    paddingHorizontal: space.md,
    borderRadius: 0,
  },
  rail: {
    alignSelf: 'center',
    paddingVertical: space.xs,
  },
  compact: {
    alignItems: 'center',
    paddingHorizontal: space.xxs,
  },
  content: {
    alignItems: 'center',
    gap: space.xs,
  },
  wordmark: {
    fontWeight: '700',
    letterSpacing: 0.4,
  },
});

type NavigationProps = {
  page: NativePage;
  onNavigate: (page: NativePage) => void;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  colors: ThemeColors;
  width: number;
  platform: NavigationPlatform;
};

export function NativeNavigation({ page, onNavigate, appearanceStyle, motion, colors, width, platform }: NavigationProps) {
  const navLayout = nativeNavigationLayout(platform, width);
  const { skeleton } = navLayout;
  const rounded = appearanceStyle === 'md3';
  const tokens = styleTokens[appearanceStyle];
  const isBottom = skeleton === 'bottom';
  const isCompactRail = skeleton === 'compactRail';
  const showLabel = skeleton === 'bottom' || skeleton === 'rail' || skeleton === 'expandedSidebar';
  const kind = showLabel ? 'button' : 'icon';

  const navigation = (
    <View
      accessibilityLabel="主导航"
      accessibilityRole="tablist"
      style={[
        navStyles.navigation,
        isBottom ? navStyles.bottomNavigation : navStyles.sideNavigation,
        {
          backgroundColor: colors.nav,
          borderColor: colors.line,
          padding: skeleton === 'rail' ? space.xs : skeleton === 'compactRail' ? space.xxs : space.sm,
        },
      ]}
    >
      {items.map(({ page: target, label, icon }) => {
        const current = target === page;
        const selectedBackground = rounded && current ? colors.accentSoft : 'transparent';
        return (
          <FeedbackPressable
            key={target}
            feedbackStyle={appearanceStyle}
            motion={motion}
            kind={kind}
            rippleColor={colors.ripple}
            accessibilityRole="tab"
            accessibilityLabel={label}
            accessibilityHint={showLabel ? undefined : label}
            accessibilityState={{ selected: current }}
            onPress={() => onNavigate(target)}
            onAccessibilityTap={() => onNavigate(target)}
            style={[
              navStyles.item,
              isBottom && navStyles.bottomItem,
              skeleton === 'rail' && navStyles.railItem,
              skeleton === 'expandedSidebar' && navStyles.expandedItem,
              isCompactRail && navStyles.compactItem,
              {
                backgroundColor: selectedBackground,
                borderRadius: rounded ? tokens.radii.navItem : (skeleton === 'expandedSidebar' ? tokens.radii.control : 0),
                minHeight: isBottom ? layout.navigation.androidMinTarget : layout.navigation.minTarget,
              },
            ]}
            contentStyle={[
              navStyles.itemContent,
              navStyles.itemContentFill,
              isBottom || skeleton === 'rail' ? navStyles.itemContentStacked : navStyles.itemContentRow,
              isCompactRail && navStyles.itemContentCompact,
              isCompactRail && navStyles.compactContent,
              isBottom && navStyles.bottomContent,
              skeleton === 'rail' && navStyles.railContent,
              skeleton === 'expandedSidebar' && navStyles.expandedContent,
            ]}
          >
            {!rounded && current && (
              <View
                accessible={false}
                style={[navStyles.selectionBar, { width: tokens.selection.barWidth, backgroundColor: colors.accent }]}
              />
            )}
            <Image
              source={icon}
              style={{ width: isCompactRail ? layout.navigation.compactIconSize : layout.navigation.iconSize, height: isCompactRail ? layout.navigation.compactIconSize : layout.navigation.iconSize }}
              tintColor={current ? colors.accent : colors.ink}
            />
            {showLabel && (
              <Text
                numberOfLines={1}
                style={[
                  navStyles.label,
                  {
                    color: current ? colors.accent : colors.ink,
                    fontWeight: current ? '700' : '600',
                    fontSize: isBottom ? typography.meta.size : typography.label.size,
                    lineHeight: isBottom ? typography.meta.lineHeight : typography.label.lineHeight,
                  },
                ]}
              >
                {label}
              </Text>
            )}
          </FeedbackPressable>
        );
      })}
    </View>
  );

  if (isBottom) return navigation;

  return (
    <View
      style={[
        navStyles.sideShell,
        {
          width: navLayout.width,
          backgroundColor: colors.nav,
          borderRightColor: colors.line,
          alignItems: skeleton === 'rail' ? 'center' : 'stretch',
          paddingHorizontal: skeleton === 'compactRail' ? 0 : space.xs,
          paddingVertical: space.lg,
        },
      ]}
    >
      <NativeBrand
        appearanceStyle={appearanceStyle}
        motion={motion}
        colors={colors}
        variant={skeleton === 'expandedSidebar' ? 'expanded' : skeleton === 'rail' ? 'rail' : 'compact'}
        onPress={() => onNavigate('项目')}
      />
      {navigation}
    </View>
  );
}

const navStyles = StyleSheet.create({
  sideShell: {
    gap: space.lg,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  navigation: {
    gap: space.xxs,
    alignSelf: 'stretch',
  },
  sideNavigation: {
    flexDirection: 'column',
  },
  bottomNavigation: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: space.xs,
    paddingHorizontal: space.sm,
    paddingVertical: space.xxs,
  },
  item: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  bottomItem: {
    flex: 1,
    alignSelf: 'stretch',
  },
  railItem: {
    alignSelf: 'stretch',
  },
  expandedItem: {
    alignSelf: 'stretch',
    justifyContent: 'flex-start',
  },
  compactItem: {
    alignSelf: 'stretch',
  },
  itemContent: {
    alignItems: 'center',
    position: 'relative',
  },
  itemContentFill: {
    width: '100%',
  },
  itemContentRow: {
    flexDirection: 'row',
    gap: space.sm,
  },
  itemContentStacked: {
    flexDirection: 'column',
    gap: 2,
  },
  itemContentCompact: {
    flexDirection: 'column',
    gap: 0,
  },
  compactContent: {
    paddingVertical: space.sm,
  },
  bottomContent: {
    paddingHorizontal: space.xs,
    paddingVertical: space.xxs,
  },
  railContent: {
    paddingHorizontal: space.xs,
    paddingVertical: space.xs,
  },
  expandedContent: {
    justifyContent: 'flex-start',
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  label: {
    textAlign: 'center',
  },
  selectionBar: {
    position: 'absolute',
    left: 0,
    top: '22%',
    bottom: '22%',
    borderRadius: 999,
  },
});
