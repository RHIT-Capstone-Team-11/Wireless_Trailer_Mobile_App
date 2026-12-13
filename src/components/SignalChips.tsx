// Toggle chips for the signals a lamp follows (HANDOFF section 10): Running, Left, Right, with Backup
// greyed out until it's implemented. Left and right can't be combined (D10).
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { SIGNALS, type Signal } from '@/icm/constants';
import { toggleSignal } from '@/icm/pairing';
import { colors, radius, type } from '@/theme';

export const SIGNAL_NAMES: Record<Signal, string> = { RUN: 'Running', LEFT: 'Left', RIGHT: 'Right', BACKUP: 'Backup' };

export function SignalChips({ value, onChange }: { value: Signal[]; onChange: (signals: Signal[]) => void }) {
  return (
    <>
      <Text style={styles.label}>Lights up with</Text>
      <View style={styles.chips}>
        {SIGNALS.map((signal) => {
          const disabled = signal === 'BACKUP';
          const on = value.includes(signal);
          return (
            <Pressable
              key={signal}
              onPress={() => onChange(toggleSignal(value, signal))}
              disabled={disabled}
              accessibilityRole="checkbox"
              accessibilityLabel={SIGNAL_NAMES[signal]}
              accessibilityState={{ checked: on, disabled }}
              style={[styles.chip, on && styles.chipOn, disabled && styles.chipDisabled]}>
              <Text style={[styles.chipText, on && { color: colors.textOnInk }]}>{SIGNAL_NAMES[signal]}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={[type.caption, { marginBottom: 12 }]}>
        Left and right can&apos;t be combined. Backup isn&apos;t available yet.
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 13, fontWeight: '700', color: colors.text, marginBottom: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  chip: {
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipDisabled: { opacity: 0.4 },
  chipText: { fontSize: 14, fontWeight: '700', color: colors.text },
});
