import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';

import { scanForTrailers, type ScannedTrailer } from '@/bluetooth/manager';
import { Button, Card, FormScreen, FormStatus, TextField } from '@/components/ui';
import { addEquipment } from '@/equipment/api';
import { colors, type } from '@/theme';

const MAX_NAME_LENGTH = 60;

type ScanStatus = 'idle' | 'scanning' | 'finished';

export default function AddEquipment() {
  const [name, setName] = useState('');
  const [truckName, setTruckName] = useState('');
  const [trailerName, setTrailerName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [scanStatus, setScanStatus] = useState<ScanStatus>('idle');
  const [scanError, setScanError] = useState<string | null>(null);
  const [found, setFound] = useState<ScannedTrailer[]>([]);
  const [selected, setSelected] = useState<ScannedTrailer | null>(null);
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
      const stop = await scanForTrailers(
        (trailer) =>
          setFound((current) => (current.some(({ id }) => id === trailer.id) ? current : [...current, trailer])),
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
      setScanError(e instanceof Error ? e.message : "Couldn't scan for trailers. Try again.");
    }
  };

  const onSave = async () => {
    const values = { name: name.trim(), truckName: truckName.trim(), trailerName: trailerName.trim() };
    if (!values.name || !values.truckName || !values.trailerName) {
      setError('Enter a name, truck and trailer.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await addEquipment({
        ...values,
        bleDeviceId: selected?.id ?? null,
        bleDeviceName: selected?.name ?? null,
      });
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save your equipment. Try again.");
      setSaving(false);
    }
  };

  const scanning = scanStatus === 'scanning';
  const nameFieldProps = { maxLength: MAX_NAME_LENGTH, autoCapitalize: 'words', returnKeyType: 'next' } as const;

  return (
    <FormScreen>
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={type.eyebrow}>Connections</Text>
          <Text style={[type.title, { marginTop: 4 }]}>Add equipment</Text>
        </View>
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Close" hitSlop={8}>
          <Feather name="x" size={24} color={colors.text} />
        </Pressable>
      </View>

      <TextField label="Name" value={name} onChangeText={setName} placeholder="Truck/Trailer 1" {...nameFieldProps} />
      <TextField label="Truck" value={truckName} onChangeText={setTruckName} placeholder="Truck 1" {...nameFieldProps} />
      <TextField
        label="Trailer"
        value={trailerName}
        onChangeText={setTrailerName}
        placeholder="Trailer 1"
        {...nameFieldProps}
      />

      <Text style={[type.heading, { marginTop: 12 }]}>Pair a trailer</Text>
      <Text style={[type.caption, { marginTop: 4, marginBottom: 14 }]}>
        Optional. Power on the trailer and stay nearby, then scan for it.
      </Text>

      <Button
        label={scanning ? 'Scanning…' : 'Scan for trailers'}
        icon="bluetooth"
        variant="secondary"
        onPress={startScan}
        busy={scanning}
      />

      {scanError && <Text style={styles.scanError}>{scanError}</Text>}
      {scanStatus === 'finished' && found.length === 0 && (
        <Text style={[type.caption, { marginTop: 12 }]}>
          No trailers found. Make sure yours is powered on and nearby, then scan again.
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
                <Text style={type.caption}>ID ending {trailer.id.slice(-6)}</Text>
              </View>
              {isSelected && <Feather name="check-circle" size={20} color={colors.text} />}
            </Card>
          </Pressable>
        );
      })}

      <View style={{ marginTop: 28 }}>
        <FormStatus error={error} />
        <Button label={selected ? 'Save and pair' : 'Save'} onPress={onSave} busy={saving} />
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
