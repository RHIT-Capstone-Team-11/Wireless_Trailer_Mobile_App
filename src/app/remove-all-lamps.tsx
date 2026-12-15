// REMOVE ALL (protocol section 6, item 7): the user types to confirm, then sees each lamp's result.
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';

import { useBluetooth } from '@/bluetooth/connection';
import { Button, Card, FormScreen, ScreenHeader, TextField } from '@/components/ui';
import { IcmError } from '@/icm/client';
import { lampName, UPDATE_IN_PROGRESS_TEXT } from '@/icm/describe';
import type { Mac } from '@/icm/messages';
import { forgetLamps } from '@/lamps/positions';
import { colors, type } from '@/theme';

const CONFIRM_WORD = 'REMOVE';

export default function RemoveAllLamps() {
  const { status, client, trailer, icm, refresh } = useBluetooth();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<{ mac: Mac; notReached: boolean }[] | null>(null);
  // Names from before the removal, for the results list.
  const [lamps] = useState(trailer.lamps);

  const removeAll = async () => {
    if (!client) return;
    setBusy(true);
    setError(null);
    try {
      const removed = await client.removeAll();
      setResults(removed);
      if (icm) void forgetLamps(icm.serial, removed.map((r) => r.mac));
      await refresh().catch(() => {});
    } catch (e) {
      setError(
        e instanceof IcmError && e.reason === 'NOT_NOW'
          ? UPDATE_IN_PROGRESS_TEXT
          : "Couldn't remove the lamps. Check the connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  if (status !== 'connected' || !client) {
    return (
      <FormScreen>
        <ScreenHeader eyebrow="Lamps" title="Remove all lamps" />
        <Text style={type.caption}>Connect to the trailer on Home first.</Text>
      </FormScreen>
    );
  }

  const unreached = results?.filter((r) => r.notReached) ?? [];

  return (
    <FormScreen>
      <ScreenHeader eyebrow={icm?.name ?? 'Lamps'} title="Remove all lamps" />

      {results ? (
        <>
          <Text style={[type.body, { marginBottom: 12 }]}>
            {results.length === 0 ? 'There were no lamps to remove.' : `Removed ${results.length} lamps from this trailer.`}
          </Text>
          {results.length > 0 && (
            <Card style={{ overflow: 'hidden' }}>
              {results.map((r, i) => (
                <View key={r.mac} style={[styles.row, i > 0 && styles.divider]}>
                  <Feather
                    name={r.notReached ? 'alert-circle' : 'check-circle'}
                    size={18}
                    color={r.notReached ? colors.amberText : colors.success}
                  />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.title}>{lampName(lamps, r.mac)}</Text>
                    <Text style={type.caption}>
                      {r.notReached ? "Lamp not reached: press its pairing button before reusing it" : 'Back in setup mode'}
                    </Text>
                  </View>
                </View>
              ))}
            </Card>
          )}
          {unreached.length > 0 && (
            <Text style={[type.caption, { marginTop: 12 }]}>
              Lamps that weren&apos;t reached are removed from the trailer but still remember it until their pairing
              button is pressed.
            </Text>
          )}
        </>
      ) : (
        <>
          <Text style={[type.body, { marginBottom: 8 }]}>
            Every lamp ({trailer.lamps.length}) is removed from this trailer and stops following the truck&apos;s lights
            until it&apos;s set up again.
          </Text>
          <Text style={[type.caption, { marginBottom: 16 }]}>To confirm, type {CONFIRM_WORD} below.</Text>
          <TextField
            label={`Type ${CONFIRM_WORD}`}
            value={typed}
            onChangeText={setTyped}
            autoCapitalize="characters"
            autoCorrect={false}
          />
          {error && <Text style={styles.error}>{error}</Text>}
          <Button
            label="Remove all lamps"
            icon="trash-2"
            variant="danger"
            onPress={removeAll}
            busy={busy}
            disabled={typed.trim().toUpperCase() !== CONFIRM_WORD}
          />
        </>
      )}
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  title: { fontSize: 15, fontWeight: '700', color: colors.text },
  error: { color: colors.danger, fontSize: 13, marginBottom: 10 },
});
