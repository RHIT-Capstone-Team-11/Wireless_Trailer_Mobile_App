// The connected trailer's lamp diagram, with positions from the cloud. Three uses:
// - overview (Home): every lamp, status colors, tap to open a lamp, "Edit layout" to drag;
// - lamp (lamp screen): this lamp highlighted and draggable, blinking with "Blink lamp";
// - setup (Set up lamps): the lamp being set up waits in a tray to be dragged to where it blinks.
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';

import { useBluetooth } from '@/bluetooth/connection';
import type { Mac } from '@/icm/messages';
import type { LampPosition } from '@/lamps/layout';
import { placeLamp, reloadLampPositions, useLampPositions } from '@/lamps/positions';
import { colors, type } from '@/theme';

import { toDiagramLamps, TrailerDiagram, type DiagramLamp } from './TrailerDiagram';
import { Card } from './ui';

type Props =
  | { mode: 'overview' }
  | { mode: 'lamp'; mac: Mac; blinking: boolean }
  | {
      mode: 'setup';
      /** Found lamps not yet saved on the ICM (only the blinking one is worth showing). */
      newLamps: DiagramLamp[];
      blinkingMac: Mac | null;
      onPlaced?: (mac: Mac, position: LampPosition) => void;
    };

export function TrailerLayout(props: Props) {
  const { icm, trailer } = useBluetooth();
  const serial = icm?.serial ?? null;
  const { positions, loaded, error: loadError } = useLampPositions(serial);
  const [editing, setEditing] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  if (!serial) return null;

  const saved = toDiagramLamps(trailer.lamps, trailer.status);
  const lamps = props.mode === 'setup' ? [...saved, ...props.newLamps] : saved;

  const draggable = new Set<Mac>(
    props.mode === 'overview'
      ? editing
        ? lamps.map((l) => l.mac)
        : []
      : props.mode === 'lamp'
        ? [props.mac]
        : lamps.map((l) => l.mac),
  );

  const move = async (mac: Mac, position: LampPosition) => {
    setSaveError(null);
    if (props.mode === 'setup') props.onPlaced?.(mac, position);
    setSaveError(await placeLamp(serial, mac, position));
  };

  const unplaced = lamps.filter((l) => !positions[l.mac]).length;
  const hint =
    props.mode === 'overview'
      ? editing
        ? 'Drag each lamp to where it is on the trailer. Changes save as you go.'
        : unplaced > 0
          ? `${unplaced} ${unplaced === 1 ? 'lamp isn’t' : 'lamps aren’t'} placed yet. Tap Edit layout to place them.`
          : 'Tap a lamp to see its details.'
      : props.mode === 'lamp'
        ? 'Drag this lamp to where it is on the trailer.'
        : 'Drag the blinking lamp to where you see it on the trailer.';

  return (
    <Card style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title}>{props.mode === 'lamp' ? 'Where it is' : 'Trailer layout'}</Text>
        {props.mode === 'overview' && trailer.lamps.length > 0 && (
          <Pressable
            onPress={() => setEditing((v) => !v)}
            accessibilityRole="button"
            accessibilityState={{ selected: editing }}
            hitSlop={8}>
            <Text style={styles.action}>{editing ? 'Done' : 'Edit layout'}</Text>
          </Pressable>
        )}
      </View>
      <Text style={[type.caption, { marginBottom: 8 }]}>{loaded ? hint : 'Loading the layout…'}</Text>
      {saveError && <Text style={styles.error}>{saveError}</Text>}
      {loadError && !saveError && (
        <View style={styles.errorRow}>
          <Text style={[styles.error, { flex: 1, marginBottom: 0 }]}>{loadError}</Text>
          <Pressable onPress={() => reloadLampPositions(serial)} accessibilityRole="button" hitSlop={8}>
            <Text style={styles.action}>Try again</Text>
          </Pressable>
        </View>
      )}
      <TrailerDiagram
        lamps={lamps}
        positions={positions}
        blinkingMac={props.mode === 'setup' ? props.blinkingMac : props.mode === 'lamp' && props.blinking ? props.mac : null}
        highlightMac={props.mode === 'lamp' ? props.mac : null}
        draggableMacs={draggable}
        onMove={move}
        onPressLamp={
          props.mode === 'overview' && !editing
            ? (mac) => router.push({ pathname: '/lamp/[mac]', params: { mac } })
            : undefined
        }
        showLegend={props.mode === 'overview'}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: 16 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  title: { fontSize: 17, fontWeight: '700', color: colors.text },
  action: { fontSize: 14, fontWeight: '700', color: colors.text },
  error: { color: colors.danger, fontSize: 13, marginBottom: 8 },
  errorRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 8 },
});
