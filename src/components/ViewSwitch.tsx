// A small icon-only segmented switch, e.g. Home's Overview | Layout. The labels aren't shown, but
// screen readers read them.
import { Pressable, StyleSheet, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';

import { colors, radius } from '@/theme';

import type { IconName } from './ui';

export function ViewSwitch<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string; icon: IconName }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <View style={styles.track} accessibilityRole="tablist">
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            onPress={() => onChange(option.value)}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={option.label}
            // Small to look at, but still easy to hit in a truck cab.
            hitSlop={{ top: 8, bottom: 8 }}
            style={({ pressed }) => [styles.option, selected && styles.selected, pressed && !selected && { opacity: 0.7 }]}>
            <Feather name={option.icon} size={16} color={selected ? colors.textOnInk : colors.text} />
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    padding: 3,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
  },
  selected: { backgroundColor: colors.ink },
});
