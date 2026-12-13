import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';

import { getConnector } from '@/icm/connector';
import type { ScannedIcm } from '@/icm/transport';
import { Button, Card, FormScreen, FormStatus, TextField } from '@/components/ui';
import { addEquipment } from '@/equipment/api';
import { NAME_MAX } from '@/icm/constants';
import { filterTextInput, validateName } from '@/icm/messages';
import { colors, type } from '@/theme';


type ScanStatus = 'idle' | 'scanning' | 'finished';

export default function AddEquipment() {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [scanStatus, setScanStatus] = useState<ScanStatus>('idle');
  const [scanError, setScanError] = useState<string | null>(null);
  const [found, setFound] = useState<ScannedIcm[]>([]);
  const [selected, setSelected] = useState<ScannedIcm | null>(null);
  const stopScanRef = useRef<(() => void) | null>(null);
  const isMounted = useRef(true);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      stopScanRef.current?.();
      stopScanRef.current = null;
    };
  }, []);

  const startScan = async () => {
    setScanStatus('scanning');
    setScanError(null);
    setFound([]);
    setSelected(null);
    try {
      const stop = await getConnector().scan(
        (trailer) =>
          setFound((current) =>
            [...current.filter(({ id }) => id !== trailer.id), trailer].sort((a, b) => (b.rssi ?? -999) - (a.rssi ?? -999)),
          ),
        () => {
          stopScanRef.current = null;
          setScanStatus('finished');
        },
      );
      if (!isMounted.current) {
        stop();
        return;
      }
      stopScanRef.current = stop;
    } catch (e) {
      console.warn('Bluetooth scan failed:', e);
      setScanStatus('idle');
      // The library rejects with raw strings and objects, which aren't fit to show.
      setScanError(e instanceof Error ? e.message : "Couldn't scan for the in-cab module. Try again.");
    }
  };

  const onSave = async () => {
    const trimmed = name.trim();
    const problem = validateName(trimmed);
    if (problem) {
      setError(problem === 'Enter a name.' ? 'Enter a name for the trailer.' : problem);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await addEquipment({
        name: trimmed,
        bleDeviceId: selected?.id ?? null,
        bleDeviceName: selected?.name ?? null,
      });
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save your trailer. Try again.");
      setSaving(false);
    }
  };

  const scanning = scanStatus === 'scanning';

  return (
    <FormScreen>
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={type.eyebrow}>Connections</Text>
          <Text style={[type.title, { marginTop: 4 }]}>Add a trailer</Text>
        </View>
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Close" hitSlop={8}>
          <Feather name="x" size={24} color={colors.text} />
        </Pressable>
      </View>

      <TextField
        label="Trailer name"
        value={name}
        onChangeText={(text) => setName(filterTextInput(text, NAME_MAX))}
        placeholder="Trailer 1"
        maxLength={NAME_MAX}
        autoCapitalize="words"
        returnKeyType="done"
      />
      <Text style={[type.caption, { marginTop: -4 }]}>
        Up to 24 letters, numbers, spaces and - &apos; / &amp;. The in-cab module shows this name, and it moves with this
        trailer to whichever truck is towing it.
      </Text>

      <Text style={[type.heading, { marginTop: 24 }]}>Link the in-cab module</Text>
      <Text style={[type.caption, { marginTop: 4, marginBottom: 14 }]}>
        Optional. Plug the in-cab module into the truck, press its pairing button, and stay nearby. Then scan for
        it.
      </Text>

      <Button
        label={scanning ? 'Scanning…' : 'Scan for in-cab module'}
        icon="bluetooth"
        variant="secondary"
        onPress={startScan}
        busy={scanning}
      />

      {scanError && <Text style={styles.scanError}>{scanError}</Text>}
      {scanStatus === 'finished' && found.length === 0 && (
        <Text style={[type.caption, { marginTop: 12 }]}>
          No in-cab module found. Make sure it&apos;s plugged in and nearby, press its pairing button, then scan
          again.
        </Text>
      )}

      {found.map((trailer) => {
        const isSelected = selected?.id === trailer.id;
        return (
          <Pressable
            key={trailer.id}
            onPress={() => setSelected(isSelected ? null : trailer)}
            accessibilityRole="radio"
            accessibilityState={{ selected: isSelected }}
            style={{ marginTop: 10 }}>
            <Card style={{ ...styles.trailerRow, ...(isSelected && styles.trailerRowSelected) }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.trailerName}>{trailer.name}</Text>
                <Text style={type.caption}>
                  {trailer.serial ? `Serial ending ${trailer.serial.slice(-5)}` : 'Serial shown after connecting'}
                </Text>
              </View>
              {isSelected && <Feather name="check-circle" size={20} color={colors.text} />}
            </Card>
          </Pressable>
        );
      })}

      <View style={{ marginTop: 28 }}>
        <FormStatus error={error} />
        <Button label={selected ? 'Save and link' : 'Save'} onPress={onSave} busy={saving} />
      </View>
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 24 },
  scanError: { color: colors.danger, marginTop: 14, fontSize: 13 },
  trailerRow: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14 },
  trailerRowSelected: { borderColor: colors.amber, backgroundColor: colors.amberSoft },
  trailerName: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: 3 },
});
