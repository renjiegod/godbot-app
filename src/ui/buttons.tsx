import React from 'react'
import { Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native'
import { radius, rgba, type as typeScale, useTheme } from './tokens.ts'

export type ButtonVariant = 'tonal' | 'surface' | 'ghost' | 'primary' | 'danger'

const ICON_SIZES = {
  sm: { box: 36, r: radius.buttonSm },
  md: { box: 40, r: radius.buttonSm },
  lg: { box: 44, r: radius.button },
} as const

export interface IconButtonProps {
  label: string
  onPress: () => void
  disabled?: boolean
  selected?: boolean
  size?: keyof typeof ICON_SIZES
  variant?: Exclude<ButtonVariant, 'danger'>
  hitSlop?: number
  style?: StyleProp<ViewStyle>
  children: React.ReactNode
}

export function IconButton({
  label,
  onPress,
  disabled,
  selected,
  size = 'md',
  variant = 'tonal',
  hitSlop,
  style,
  children,
}: IconButtonProps) {
  const { p, dark } = useTheme()
  const spec = ICON_SIZES[size]

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={selected !== undefined ? { selected, disabled: !!disabled } : disabled ? { disabled: true } : undefined}
      disabled={disabled}
      hitSlop={hitSlop}
      onPress={onPress}
      style={({ pressed }) => [
        styles.iconBase,
        { width: spec.box, height: spec.box, borderRadius: spec.r },
        variantStyle(p, dark, variant, !!selected, pressed && !disabled),
        pressed && !disabled && styles.pressed,
        disabled && styles.disabled,
        style,
      ]}
    >
      {children}
    </Pressable>
  )
}

export interface ActionButtonProps {
  label: string
  accessibilityLabel?: string
  icon?: React.ReactNode
  onPress: () => void
  disabled?: boolean
  selected?: boolean
  size?: 'sm' | 'md'
  variant?: ButtonVariant
  style?: StyleProp<ViewStyle>
}

export function ActionButton({
  label,
  accessibilityLabel,
  icon,
  onPress,
  disabled,
  selected,
  size = 'md',
  variant = 'tonal',
  style,
}: ActionButtonProps) {
  const { p, dark } = useTheme()
  const isSm = size === 'sm'
  const textColor =
    variant === 'primary'
      ? p.accentInk
      : variant === 'danger'
        ? p.danger
        : selected
          ? p.accent
          : p.ink

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={selected !== undefined ? { selected, disabled: !!disabled } : disabled ? { disabled: true } : undefined}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionBase,
        {
          minHeight: isSm ? 36 : 42,
          borderRadius: isSm ? radius.buttonSm : radius.button,
          paddingHorizontal: isSm ? 12 : 14,
        },
        variantStyle(p, dark, variant, !!selected, pressed && !disabled),
        pressed && !disabled && styles.pressed,
        disabled && styles.disabled,
        style,
      ]}
    >
      {icon}
      <Text style={[isSm ? typeScale.small : typeScale.rowName, { color: textColor, fontWeight: '500' }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  )
}

function variantStyle(
  p: ReturnType<typeof useTheme>['p'],
  dark: boolean,
  variant: ButtonVariant,
  selected: boolean,
  pressed: boolean,
): ViewStyle {
  if (variant === 'primary') {
    return { backgroundColor: p.accent, opacity: pressed ? 0.88 : 1 }
  }
  if (selected) {
    return {
      backgroundColor: rgba(p.accent, dark ? (pressed ? 0.28 : 0.2) : pressed ? 0.18 : 0.12),
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: rgba(p.accent, dark ? 0.42 : 0.34),
    }
  }
  if (variant === 'danger') {
    return {
      backgroundColor: pressed ? rgba(p.danger, dark ? 0.24 : 0.14) : p.dangerSoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: rgba(p.danger, dark ? 0.34 : 0.24),
    }
  }
  if (variant === 'surface') {
    return {
      backgroundColor: pressed ? p.btnTonalActive : p.card,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: p.btnBorder,
    }
  }
  if (variant === 'ghost') {
    return {
      backgroundColor: pressed ? p.hover : 'transparent',
    }
  }
  return {
    backgroundColor: pressed ? p.btnTonalActive : p.btnTonal,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: p.btnBorder,
  }
}

const styles = StyleSheet.create({
  iconBase: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionBase: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  pressed: {
    transform: [{ scale: 0.97 }],
  },
  disabled: {
    opacity: 0.42,
  },
})
