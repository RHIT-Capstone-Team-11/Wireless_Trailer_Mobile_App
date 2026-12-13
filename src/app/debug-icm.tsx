// Development-only screen for talking to an ICM (simulated or real) by hand. Not shown in production:
// the root layout only registers it when DEV_TOOLS is true (src/lib/devSettings.ts).
import { useEffect, useReducer, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View, type ScrollViewInstance } from 'react-native';

import { useBluetooth } from '@/bluetooth/connection';
import { IcmError } from '@/icm/client';
import { getConnector } from '@/icm/connector';
import { PROTOCOL_VERSION } from '@/icm/constants';
import { formatCommand, type Command } from '@/icm/messages';
import type { ScannedIcm, Transport } from '@/icm/transport';
import { MOCK_SCENARIOS, mockIcms, mockOptions, type MockIcm } from '@/icm/transports/mock';
import { Button, Card, FormScreen, ScreenHeader } from '@/components/ui';
import { usesSimulatedTrailer } from '@/lib/devSettings';
import { colors, radius, type } from '@/theme';

const QUICK_COMMANDS: Command[] = [
  { type: 'VERSION' },
  { type: 'TIME', utcSeconds: 0 },
  { type: 'LIST' },
  { type: 'ALERTS' },
  { type: 'STATUS' },
  { type: 'STATUS ON' },
  { type: 'STATUS OFF' },
  { type: 'PAIR START' },
  { type: 'DONE' },
  { type: 'PAIR CANCEL' },
  { type: 'FLASH STOP' },
];
const MAX_LOG_LINES = 200;

/** TIME carries the clock at the moment it is sent. */
const withCurrentTime = (command: Command): Command =>
  command.type === 'TIME' ? { ...command, utcSeconds: Date.now() / 1000 } : command;

export default function DebugIcm() {
  const { status, error, icm, client, connect, disconnect } = useBluetooth();
  const simulated = usesSimulatedTrailer();
  const [log, setLog] = useState<string[]>([]);
  const [found, setFound] = useState<ScannedIcm[]>([]);
  const [scanning, setScanning] = useState(false);
  const [raw, setRaw] = useState('');
  const scrollRef = useRef<ScrollViewInstance>(null);
  // A link with no connection sequence, for firmware that doesn't answer VERSION yet.
  const [rawLink, setRawLink] = useState<Transport | null>(null);
  const [rawConnecting, setRawConnecting] = useState(false);
  const link = client?.transport ?? rawLink;

  const addLog = (line: string) => setLog((current) => [...current.slice(-(MAX_LOG_LINES - 1)), line]);

  // Every message from the ICM, including replies to commands the app sent on its own.
  useEffect(() => {
    if (!client) return;
    return client.transport.onMessage((text) =>
      setLog((current) => [...current.slice(-(MAX_LOG_LINES - 1)), `← ${text}`]),
    );
  }, [client]);

  useEffect(() => {
    if (!rawLink) return;
    const stopMessages = rawLink.onMessage((text) =>
      setLog((current) => [...current.slice(-(MAX_LOG_LINES - 1)), `← ${text}`]),
    );
    const stopLost = rawLink.onLost(() => {
      setLog((current) => [...current, '! Raw link lost']);
      setRawLink(null);
    });
    return () => {
      stopMessages?.();
      stopLost?.();
    };
  }, [rawLink]);

  const connectRaw = async (scanned: ScannedIcm) => {
    setRawConnecting(true);
    addLog(`… Raw connect to ${scanned.name} (${scanned.serial ?? 'no serial in advert'})`);
    try {
      const transport = await getConnector().connect(scanned);
      addLog(`✓ Connected, bonded and subscribed. MTU ${transport.mtu}`);
      setRawLink(transport);
    } catch (e) {
      addLog(`! ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setRawConnecting(false);
    }
  };

  const disconnectRaw = () => {
    rawLink?.disconnect();
    setRawLink(null);
    addLog('… Raw link closed');
  };

  const scan = async () => {
    setFound([]);
    setScanning(true);
    try {
      await getConnector().scan(
        (scanned) => setFound((current) => [...current.filter((s) => s.id !== scanned.id), scanned]),
        () => setScanning(false),
      );
    } catch (e) {
      setScanning(false);
      addLog(`! ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const send = async (command: Command) => {
    const full = withCurrentTime(command);
    addLog(`→ ${formatCommand(full)}`);
    try {
      // Raw link: write only; any answer shows in the log.
      if (!client && rawLink) return await rawLink.writeCommand(formatCommand(full));
      if (!client) return;
      await client.request(full);
    } catch (e) {
      addLog(`! ${e instanceof IcmError ? e.message : String(e)}`);
    }
  };

  // Bypasses the client's queue and reply matching, so the reply may also be logged as unexpected.
  const sendRaw = async () => {
    if (!link || !raw.trim()) return;
    addLog(`→ ${raw.trim()} (raw)`);
    try {
      await link.writeCommand(raw.trim());
      setRaw('');
    } catch (e) {
      addLog(`! ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const mock = simulated ? (mockIcms.find((m) => m.serial === icm?.serial) ?? null) : null;

  return (
    <FormScreen>
      <ScreenHeader eyebrow="Developer" title="ICM debug" />

      <Card style={styles.section}>
        <Text style={styles.label}>
          {simulated ? 'Simulated trailers' : 'Real Bluetooth'} · {status}
          {icm ? ` · ${icm.name} (${icm.serial}, fw ${icm.firmware}, protocol ${icm.protocol})` : ''}
        </Text>
        {error && <Text style={styles.error}>{error}</Text>}
        {rawLink ? (
          <Button label="Close raw link" icon="x" variant="secondary" onPress={disconnectRaw} />
        ) : status === 'disconnected' ? (
          <>
            <Button label={scanning ? 'Scanning…' : 'Scan'} icon="search" variant="secondary" onPress={scan} busy={scanning} />
            {found.map((scanned) => (
              <Pressable
                key={scanned.id}
                onPress={() => connect(scanned.id)}
                accessibilityRole="button"
                accessibilityLabel={`Connect to ${scanned.name}`}
                style={styles.foundRow}>
                <Text style={styles.label}>{scanned.name}</Text>
                <Text style={type.caption}>
                  {scanned.serial ?? 'serial after connect'} · {scanned.rssi ?? '?'} dBm
                </Text>
                <Pressable
                  onPress={() => connectRaw(scanned)}
                  disabled={rawConnecting}
                  accessibilityRole="button"
                  accessibilityLabel={`Raw connect to ${scanned.name}`}
                  hitSlop={6}>
                  <Text style={styles.link}>{rawConnecting ? 'Connecting…' : 'Raw connect (skip VERSION, TIME, LIST…)'}</Text>
                </Pressable>
              </Pressable>
            ))}
          </>
        ) : (
          <Button label="Disconnect" icon="x" variant="secondary" onPress={disconnect} />
        )}
      </Card>

      {link && (
        <Card style={styles.section}>
          <Text style={type.heading}>Commands{rawLink ? ' (raw link)' : ''}</Text>
          <View style={styles.chips}>
            {QUICK_COMMANDS.map((command) => (
              <Pressable
                key={command.type}
                onPress={() => send(command)}
                accessibilityRole="button"
                style={styles.chip}>
                <Text style={styles.chipText}>{command.type}</Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.rawRow}>
            <TextInput
              value={raw}
              onChangeText={setRaw}
              placeholder="Raw command, e.g. FLASH 11:22:33:44:55:01"
              autoCapitalize="characters"
              autoCorrect={false}
              onSubmitEditing={sendRaw}
              style={styles.rawInput}
              accessibilityLabel="Raw command"
            />
            <Button label="Send" onPress={sendRaw} />
          </View>
        </Card>
      )}

      {simulated && <MockControls mock={mock} />}

      <Card style={styles.section}>
        <View style={styles.logHeader}>
          <Text style={type.heading}>Log</Text>
          <Pressable onPress={() => setLog([])} accessibilityRole="button" hitSlop={8}>
            <Text style={styles.link}>Clear</Text>
          </Pressable>
        </View>
        <ScrollView
          ref={scrollRef}
          style={styles.log}
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}>
          {log.length === 0 ? (
            <Text style={type.caption}>Messages to and from the ICM appear here.</Text>
          ) : (
            log.map((line, i) => (
              <Text key={i} style={styles.logLine} selectable>
                {line}
              </Text>
            ))
          )}
        </ScrollView>
      </Card>
    </FormScreen>
  );
}

function MockControls({ mock: connectedMock }: { mock: MockIcm | null }) {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [selected, setSelected] = useState(0);
  const mock = connectedMock ?? mockIcms[selected];
  const [scenarioError, setScenarioError] = useState<string | null>(null);

  useEffect(() => mock.onChange(rerender), [mock]);

  const toggle = (key: 'removeNotReached' | 'dropLogPacket') => {
    mockOptions[key] = !mockOptions[key];
    rerender();
  };
  const quickBlink = mockOptions.blinkTimeoutMs < 60_000;
  const windowOpen = mock.bondingWindowOpen;

  return (
    <Card style={styles.section}>
      <Text style={type.heading}>Simulated ICM</Text>
      {!connectedMock && (
        <View style={styles.chips}>
          {mockIcms.map((m, i) => (
            <Pressable
              key={m.serial}
              onPress={() => setSelected(i)}
              accessibilityRole="radio"
              accessibilityState={{ selected: i === selected }}
              style={[styles.chip, i === selected && styles.chipOn]}>
              <Text style={styles.chipText}>{m.name}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <Text style={type.caption}>
        {mock.name} · {mock.serial} · {mock.bonded ? 'phone bonded' : 'not bonded'}
        {windowOpen ? ' · bonding window open' : ''} · {mock.lamps.length} lamps · protocol {mock.protocol}
        {mock.isPairing ? ' · pairing' : ''}
        {mock.blinkingLamp ? ` · blinking ${mock.blinkingLamp.slice(-5)}` : ''}
      </Text>

      <View style={styles.chips}>
        <SmallButton label="Press ICM button (SW3)" onPress={() => mock.pressButton()} />
        <SmallButton label="Forget phones" onPress={() => mock.forgetPhones()} />
        <SmallButton label="Drop connection" onPress={() => mock.dropConnection()} />
        <SmallButton
          label={`Protocol ${PROTOCOL_VERSION - 1} / ${PROTOCOL_VERSION} / ${PROTOCOL_VERSION + 1}`}
          onPress={() => mock.cycleProtocol()}
        />
      </View>

      <Toggle
        label="Blink times out after 5 s (real: 60 s)"
        value={quickBlink}
        onChange={() => {
          mockOptions.blinkTimeoutMs = quickBlink ? 60_000 : 5_000;
          rerender();
        }}
      />
      <Toggle label="REMOVE answers NOT_REACHED" value={mockOptions.removeNotReached} onChange={() => toggle('removeNotReached')} />
      <Toggle label="Drop a packet in the next log" value={mockOptions.dropLogPacket} onChange={() => toggle('dropLogPacket')} />

      <Text style={[styles.label, { marginTop: 8 }]}>Alert scenarios</Text>
      <View style={styles.chips}>
        {MOCK_SCENARIOS.map(({ id, label }) => (
          <SmallButton
            key={id}
            label={label}
            onPress={() => {
              setScenarioError(null);
              try {
                mock.scenario(id);
              } catch (e) {
                setScenarioError(e instanceof Error ? e.message : String(e));
              }
            }}
          />
        ))}
      </View>
      {scenarioError && <Text style={styles.error}>{scenarioError}</Text>}
    </Card>
  );
}

function SmallButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={styles.chip}>
      <Text style={styles.chipText}>{label}</Text>
    </Pressable>
  );
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: () => void }) {
  return (
    <View style={styles.toggleRow}>
      <Text style={[type.caption, { flex: 1 }]}>{label}</Text>
      <Switch
        value={value}
        onValueChange={onChange}
        accessibilityLabel={label}
        trackColor={{ true: colors.amber, false: colors.border }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { padding: 16, gap: 10, marginBottom: 14 },
  label: { fontSize: 14, fontWeight: '700', color: colors.text },
  error: { fontSize: 13, color: colors.danger },
  link: { fontSize: 13, fontWeight: '700', color: colors.text },
  foundRow: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    padding: 12,
    gap: 2,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  chipOn: { backgroundColor: colors.amberSoft, borderColor: colors.amber },
  chipText: { fontSize: 12, fontWeight: '700', color: colors.text },
  rawRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  rawInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    color: colors.text,
    backgroundColor: colors.surface,
  },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  logHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  log: { maxHeight: 320 },
  logLine: { fontFamily: 'monospace', fontSize: 11, color: colors.text, marginBottom: 2 },
});
