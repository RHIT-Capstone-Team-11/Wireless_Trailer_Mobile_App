import type { ComponentProps, PropsWithChildren, ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';

import { colors, radius, type } from '@/theme';

export type IconName = ComponentProps<typeof Feather>['name'];

export function Card({ children, style }: PropsWithChildren<{ style?: ViewStyle }>) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function IconTile({ name, size = 40 }: { name: IconName; size?: number }) {
  return (
    <View style={[styles.iconTile, { width: size, height: size }]}>
      <Feather name={name} size={size * 0.48} color={colors.text} />
    </View>
  );
}

export function SectionHeader({
  eyebrow,
  title,
  right,
}: {
  eyebrow: string;
  title: string;
  right?: ReactNode;
}) {
  return (
    <View style={styles.sectionHeader}>
      <View style={{ flex: 1 }}>
        <Text style={type.eyebrow}>{eyebrow}</Text>
        <Text style={[type.heading, { marginTop: 4 }]}>{title}</Text>
      </View>
      {right}
    </View>
  );
}

export function Pill({ label }: { label: string }) {
  return (
    <View style={styles.pill}>
      <Text style={styles.pillText}>{label}</Text>
    </View>
  );
}

/** A scrolling screen that keeps focused fields above the keyboard. */
export function FormScreen({ children }: PropsWithChildren) {
  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.screenContent} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function ScreenHeader({ eyebrow, title }: { eyebrow: string; title: string }) {
  return (
    <View style={{ marginBottom: 24 }}>
      <Pressable
        onPress={() => router.back()}
        accessibilityRole="button"
        accessibilityLabel="Back"
        hitSlop={8}
        style={styles.back}>
        <Feather name="chevron-left" size={22} color={colors.text} />
      </Pressable>
      <Text style={type.eyebrow}>{eyebrow}</Text>
      <Text style={[type.title, { marginTop: 4 }]}>{title}</Text>
    </View>
  );
}

export function TextField({ label, style, ...props }: TextInputProps & { label: string }) {
  return (
    <View style={{ marginBottom: 16 }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        placeholderTextColor={colors.textMuted}
        {...props}
        style={[styles.input, props.editable === false && styles.inputDisabled, style]}
      />
    </View>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'danger';

const BUTTON_TEXT_COLORS: Record<ButtonVariant, string> = {
  primary: colors.ink,
  secondary: colors.textOnInk,
  danger: colors.danger,
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  icon,
  busy = false,
  disabled = false,
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  icon?: IconName;
  busy?: boolean;
  disabled?: boolean;
  style?: ViewStyle;
}) {
  const textColor = BUTTON_TEXT_COLORS[variant];
  const inactive = busy || disabled;
  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityState={{ busy, disabled: inactive }}
      style={({ pressed }) => [styles.button, styles[variant], (pressed || inactive) && { opacity: 0.85 }, style]}>
      {busy ? (
        <ActivityIndicator size="small" color={textColor} />
      ) : (
        icon && <Feather name={icon} size={16} color={textColor} />
      )}
      <Text style={[styles.buttonText, { color: textColor }]}>{label}</Text>
    </Pressable>
  );
}

/** A bar for long transfers (log downloads, firmware). Shows progress, not time estimates (HANDOFF 14). */
export function ProgressBar({ value, label }: { value: number; label: string }) {
  const percent = Math.max(0, Math.min(1, value)) * 100;
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now: Math.round(percent) }}>
      <View style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: `${percent}%` }]} />
      </View>
      <Text style={[type.caption, { marginTop: 6 }]}>{label}</Text>
    </View>
  );
}

export function FormStatus({ error, notice }: { error?: string | null; notice?: string | null }) {
  return (
    <>
      {error && <Text style={styles.error}>{error}</Text>}
      {notice && <Text style={styles.notice}>{notice}</Text>}
    </>
  );
}

const styles = StyleSheet.create({
  progressTrack: { height: 8, borderRadius: radius.pill, backgroundColor: colors.border, overflow: 'hidden' },
  progressFill: { height: 8, borderRadius: radius.pill, backgroundColor: colors.amber },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  iconTile: {
    borderRadius: radius.sm,
    backgroundColor: colors.amberSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    marginTop: 28,
    marginBottom: 12,
  },
  pill: {
    backgroundColor: colors.amberSoft,
    borderRadius: radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  pillText: { fontSize: 11, fontWeight: '700', color: colors.text },
  screen: { flex: 1, backgroundColor: colors.background },
  screenContent: { padding: 20, paddingBottom: 32 },
  back: { marginLeft: -6, marginBottom: 12, alignSelf: 'flex-start' },
  label: { fontSize: 13, fontWeight: '600', color: colors.text, marginBottom: 8 },
  input: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 14,
    paddingVertical: 14,
    fontSize: 15,
    color: colors.text,
  },
  inputDisabled: { backgroundColor: colors.background, color: colors.textMuted },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    borderRadius: radius.sm,
    paddingVertical: 15,
  },
  primary: { backgroundColor: colors.amber },
  secondary: { backgroundColor: colors.ink },
  danger: { backgroundColor: colors.dangerSoft, borderWidth: 1, borderColor: colors.dangerBorder },
  buttonText: { fontWeight: '700', fontSize: 15 },
  error: { color: colors.danger, marginTop: 4, marginBottom: 12, fontSize: 13 },
  notice: { color: colors.text, marginTop: 4, marginBottom: 12, fontSize: 13 },
});
