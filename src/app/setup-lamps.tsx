// Set up lamps (HANDOFF 9.5, protocol section 6): PAIR START, tap a found lamp to make it blink,
// label it and pick its signals, then Done. Lamps are saved on the ICM one at a time, at each OK.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';

import { useBluetooth } from '@/bluetooth/connection';
import { SIGNAL_NAMES, SignalChips } from '@/components/SignalChips';
import { TrailerLayout } from '@/components/TrailerLayout';
import { Button, Card, FormScreen, ScreenHeader, TextField } from '@/components/ui';
import { IcmError } from '@/icm/client';
import { FAIL_TEXT, LABEL_MAX, MAX_LAMPS, type Signal } from '@/icm/constants';
import { filterTextInput, validateLabel, validateSignals, type Incoming, type Mac } from '@/icm/messages';
import {
  applyPairingEvent,
  lampBlinking,
  lampNotice,
  lampSaved,
  startPairing,
  type FoundLamp,
} from '@/icm/pairing';
import { sideMismatch, suggestFor, type LampPosition } from '@/lamps/layout';
import { useLampPositions } from '@/lamps/positions';
import { colors, type } from '@/theme';

type Phase = 'starting' | 'pairing' | 'finishing' | 'ended' | 'failed';

function failText(e: unknown) {
  if (e instanceof IcmError) {
    if (e.reason && FAIL_TEXT[e.reason]) return FAIL_TEXT[e.reason];
    if (e.code === 'TIMEOUT') return "The trailer didn't answer. Try again.";
    if (e.code === 'DISCONNECTED') return 'The connection to the trailer was lost.';
  }
  return 'Something went wrong. Try again.';
}

function signalWord(rssi: number) {
  return rssi >= -60 ? 'Strong signal' : rssi >= -75 ? 'Fair signal' : 'Weak signal';
}

export default function SetUpLamps() {
  const { status, client, trailer, icm, refresh } = useBluetooth();
  const [phase, setPhase] = useState<Phase>('starting');
  const [problem, setProblem] = useState<string | null>(null);
  const [pairing, setPairing] = useState(startPairing);
  const [attempt, setAttempt] = useState(0);
  // Name and signals suggested from where each new lamp was dropped on the diagram.
  const [suggestions, setSuggestions] = useState<Record<Mac, { label: string; signals: Signal[] }>>({});
  const { positions } = useLampPositions(icm?.serial);
  // Whether the ICM is in pairing mode, so leaving the screen can end it.
  const activeRef = useRef(false);

  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    const stopEvents = client.onEvent((message: Incoming) => setPairing((s) => applyPairingEvent(s, message)));
    const begin = async () => {
      try {
        try {
          await client.pairStart();
        } catch (e) {
          // Still pairing from an earlier visit: end that session and start fresh.
          if (!(e instanceof IcmError && e.reason === 'NOT_NOW')) throw e;
          await client.pairCancel();
          await client.pairStart();
        }
        activeRef.current = true;
        if (!cancelled) setPhase('pairing');
      } catch (e) {
        if (!cancelled) {
          setProblem(failText(e));
          setPhase('failed');
        }
      }
    };
    begin();
    return () => {
      cancelled = true;
      stopEvents();
      // Leaving without Done: end pairing. Lamps already saved are kept.
      if (activeRef.current) {
        activeRef.current = false;
        client.pairCancel().catch(() => {});
        refresh().catch(() => {});
      }
    };
  }, [client, attempt, refresh]);

  useEffect(() => {
    if (pairing.ended) activeRef.current = false;
  }, [pairing.ended]);

  const pick = useCallback(
    async (mac: Mac) => {
      if (!client) return;
      setPairing((s) => lampBlinking(s, mac));
      try {
        await client.flash(mac);
      } catch (e) {
        const gone = e instanceof IcmError && e.reason === 'UNKNOWN_MAC';
        setPairing((s) => lampNotice(s, mac, failText(e), gone));
      }
    },
    [client],
  );

  const finish = async (how: 'done' | 'cancel') => {
    if (!client) return router.back();
    setPhase('finishing');
    try {
      if (how === 'done') await client.pairDone();
      else await client.pairCancel();
    } catch {
      // Already ended (e.g. timed out): nothing to end.
    }
    activeRef.current = false;
    await refresh().catch(() => {});
    router.back();
  };

  const startAgain = () => {
    setPairing(startPairing);
    setProblem(null);
    setPhase('starting');
    setAttempt((n) => n + 1);
  };

  const onTrailer = trailer.lamps.length;
  const lost = status !== 'connected' || !client;
  const ended = !lost && (pairing.ended !== null || phase === 'failed');

  return (
    <FormScreen>
      <ScreenHeader eyebrow={icm?.name ?? 'Trailer'} title="Set up lamps" />

      {lost ? (
        <Card style={styles.notice}>
          <Text style={styles.title}>Not connected</Text>
          <Text style={type.caption}>
            Connect to the trailer on Home, then open Set up lamps again. Lamps already set up are kept.
          </Text>
        </Card>
      ) : ended ? (
        <Card style={styles.notice}>
          <Text style={styles.title}>Lamp setup stopped</Text>
          <Text style={type.caption}>
            {problem ??
              (pairing.ended === 'TIMEOUT'
                ? 'Setup ended after 10 minutes with no activity.'
                : 'The trailer ended lamp setup.')}{' '}
            Lamps already set up are kept.
          </Text>
          <Button label="Start again" onPress={startAgain} style={{ marginTop: 12 }} />
        </Card>
      ) : (
        <>
          <Text style={type.body}>
            Make sure the trailer is plugged in. New lamps appear below. Tap one to make it blink, then name it.
          </Text>
          <Text style={[type.caption, { marginTop: 6 }]}>
            {onTrailer} of {MAX_LAMPS} lamps on this trailer
          </Text>

          {(pairing.blinking || onTrailer > 0) && (
            <View style={{ marginTop: 16 }}>
              <TrailerLayout
                mode="setup"
                newLamps={
                  pairing.blinking && pairing.found.some((l) => l.mac === pairing.blinking)
                    ? [{ mac: pairing.blinking, label: `Lamp ${pairing.blinking.slice(-5)}`, tone: 'new' }]
                    : []
                }
                blinkingMac={pairing.blinking}
                onPlaced={(mac, position) => {
                  if (pairing.found.some((l) => l.mac === mac)) {
                    setSuggestions((s) => ({ ...s, [mac]: suggestFor(position) }));
                  }
                }}
              />
            </View>
          )}

          <Text style={[type.eyebrow, styles.sectionLabel]}>Nearby lamps</Text>
          {phase === 'starting' ? (
            <Card style={styles.searching}>
              <ActivityIndicator color={colors.amber} />
              <Text style={type.caption}>Starting lamp setup…</Text>
            </Card>
          ) : pairing.found.length === 0 ? (
            <Card style={styles.searching}>
              <ActivityIndicator color={colors.amber} />
              <Text style={type.caption}>Looking for lamps that aren&apos;t set up yet…</Text>
            </Card>
          ) : (
            <View style={{ gap: 10 }}>
              {pairing.found.map((lamp) => (
                <FoundRow
                  key={lamp.mac}
                  lamp={lamp}
                  blinking={pairing.blinking === lamp.mac}
                  notice={pairing.notice?.mac === lamp.mac ? pairing.notice.text : null}
                  full={onTrailer >= MAX_LAMPS}
                  suggestion={suggestions[lamp.mac] ?? null}
                  position={positions[lamp.mac]}
                  onPick={() => pick(lamp.mac)}
                  onSave={async (label, signals) => {
                    if (!client) return;
                    await client.label(lamp.mac, signals, label);
                    setPairing((s) => lampSaved(s, { mac: lamp.mac, label, signals }));
                    refresh().catch(() => {});
                  }}
                />
              ))}
            </View>
          )}

          {pairing.saved.length > 0 && (
            <>
              <Text style={[type.eyebrow, styles.sectionLabel]}>Set up</Text>
              <Card style={{ overflow: 'hidden' }}>
                {pairing.saved.map((lamp, i) => (
                  <View key={lamp.mac} style={[styles.savedRow, i > 0 && styles.divider]}>
                    <Feather name="check-circle" size={18} color={colors.success} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.title}>{lamp.label}</Text>
                      <Text style={type.caption}>{lamp.signals.map((s) => SIGNAL_NAMES[s]).join(' + ')}</Text>
                    </View>
                  </View>
                ))}
              </Card>
            </>
          )}

          <View style={{ marginTop: 28, gap: 10 }}>
            <Button label="Done" onPress={() => finish('done')} busy={phase === 'finishing'} />
            <Button
              label="Cancel"
              variant="danger"
              onPress={() => finish('cancel')}
              disabled={phase === 'finishing'}
            />
            <Text style={[type.caption, { textAlign: 'center' }]}>Lamps already set up are kept.</Text>
          </View>
        </>
      )}
    </FormScreen>
  );
}

function FoundRow({
  lamp,
  blinking,
  notice,
  full,
  suggestion,
  position,
  onPick,
  onSave,
}: {
  lamp: FoundLamp;
  blinking: boolean;
  notice: string | null;
  full: boolean;
  /** From where the lamp was dropped on the diagram; fills in whatever the user hasn't typed or picked. */
  suggestion: { label: string; signals: Signal[] } | null;
  position: LampPosition | undefined;
  onPick: () => void;
  onSave: (label: string, signals: Signal[]) => Promise<void>;
}) {
  const [label, setLabel] = useState('');
  const [signals, setSignals] = useState<Signal[]>(['RUN']);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [labelTouched, setLabelTouched] = useState(false);
  const [signalsTouched, setSignalsTouched] = useState(false);

  // A new suggestion (the lamp was dropped somewhere) fills in what the user hasn't typed or picked.
  // Done during render, React's pattern for adjusting state when a prop changes.
  const [seenSuggestion, setSeenSuggestion] = useState(suggestion);
  if (suggestion !== seenSuggestion) {
    setSeenSuggestion(suggestion);
    if (suggestion && !labelTouched) setLabel(suggestion.label);
    if (suggestion && !signalsTouched) setSignals(suggestion.signals);
  }

  const save = async () => {
    const trimmed = label.trim();
    const problem = validateLabel(trimmed) ?? validateSignals(signals);
    if (problem) return setError(problem);
    setSaving(true);
    setError(null);
    try {
      await onSave(trimmed, signals);
    } catch (e) {
      setError(failText(e));
      setSaving(false);
    }
  };

  return (
    <Card style={{ overflow: 'hidden', ...(blinking && styles.blinkingCard) }}>
      <Pressable
        onPress={onPick}
        disabled={blinking || full}
        accessibilityRole="button"
        accessibilityLabel={blinking ? 'This lamp is blinking' : `Make lamp ending ${lamp.mac.slice(-5)} blink`}
        style={({ pressed }) => [styles.foundRow, pressed && { opacity: 0.7 }]}>
        <Feather name={blinking ? 'zap' : 'sun'} size={20} color={blinking ? colors.amberText : colors.text} />
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Lamp {lamp.mac.slice(-5)}</Text>
          <Text style={type.caption}>
            {blinking ? 'Blinking: look for the blinking lamp on the trailer' : signalWord(lamp.rssi)}
          </Text>
          {notice && <Text style={styles.noticeText}>{notice}</Text>}
        </View>
        {!blinking && <Text style={styles.action}>{full ? 'Trailer full' : 'Blink'}</Text>}
      </Pressable>

      {blinking && (
        <View style={styles.form}>
          <TextField
            label="Name this lamp"
            value={label}
            onChangeText={(text) => {
              setLabelTouched(true);
              setLabel(filterTextInput(text, LABEL_MAX));
            }}
            placeholder={suggestion ? suggestion.label : 'left tail light'}
            maxLength={LABEL_MAX}
            autoFocus
          />
          <SignalChips
            value={signals}
            onChange={(next) => {
              setSignalsTouched(true);
              setSignals(next);
            }}
          />
          {!position && (
            <Text style={[type.caption, { marginBottom: 10 }]}>
              Tip: drag the blinking lamp on the diagram above to where it is, and its name fills in.
            </Text>
          )}
          {sideMismatch(position, signals) && <Text style={styles.warning}>{sideMismatch(position, signals)}</Text>}
          {error && <Text style={styles.error}>{error}</Text>}
          <Button label="Save lamp" onPress={save} busy={saving} />
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  notice: { padding: 16, gap: 6 },
  title: { fontSize: 15, fontWeight: '700', color: colors.text },
  sectionLabel: { marginTop: 24, marginBottom: 10 },
  searching: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16 },
  foundRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16 },
  blinkingCard: { borderColor: colors.amber, backgroundColor: colors.amberSoft },
  action: { fontSize: 14, fontWeight: '700', color: colors.text },
  noticeText: { fontSize: 13, fontWeight: '700', color: colors.danger, marginTop: 4 },
  form: { paddingHorizontal: 16, paddingBottom: 16 },
  error: { color: colors.danger, fontSize: 13, marginBottom: 10 },
  warning: { color: colors.amberText, fontSize: 13, fontWeight: '600', marginBottom: 10 },
  savedRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
});
