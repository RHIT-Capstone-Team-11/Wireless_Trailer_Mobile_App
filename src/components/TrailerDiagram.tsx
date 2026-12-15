// Top-down truck and trailer with each lamp as a dot where it sits on the trailer. Lamps can be dragged
// into place; the one blinking on the trailer (FLASH) blinks here too, at the same 2 Hz.
// The truck's own (wired) brake lights are drawn as fixed reference marks; they aren't Wire[Less] lamps.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, PanResponder, Platform, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, G, Line, Rect, Text as SvgText } from 'react-native-svg';

import type { LampStatus, Mac, PairedLamp } from '@/icm/messages';
import { lampDisconnected, lampNeedsAttention } from '@/icm/trailerState';
import { clampPosition, describePosition, type LampPosition } from '@/lamps/layout';
import type { Positions } from '@/lamps/positions';
import { colors, radius, type } from '@/theme';

export type LampTone = 'ok' | 'attention' | 'offline' | 'new';

export type DiagramLamp = { mac: Mac; label: string; tone: LampTone };

type Props = {
  lamps: DiagramLamp[];
  positions: Positions;
  /** The lamp blinking on the trailer right now (FLASH), or null. */
  blinkingMac?: Mac | null;
  /** Drawn larger, e.g. the lamp whose screen this is. */
  highlightMac?: Mac | null;
  /** Lamps that can be dragged. Unplaced ones wait in a tray under the trailer. */
  draggableMacs?: ReadonlySet<Mac>;
  onMove?: (mac: Mac, position: LampPosition) => void;
  onPressLamp?: (mac: Mac) => void;
  /** A numbered list under the diagram (names, positions, status words). */
  showLegend?: boolean;
};

const DOT = 26;
/** Half a blink: 2 Hz, matching the lamp (protocol section 6). */
const BLINK_HALF_MS = 250;
/** Drops this far outside the trailer still count (lamps sit on its edges). */
const DROP_SLACK = 28;
const TRAY_HEIGHT = 74;
/**
 * Web only: a drag that starts on a dot mustn't scroll the page or select text. (React Native Web
 * supports these styles; they aren't in React Native's types, hence the cast.)
 */
const DRAG_WEB = (Platform.OS === 'web' ? { touchAction: 'none', userSelect: 'none', cursor: 'grab' } : {}) as object;
/** SVG text falls back to a serif font on web; match the app's sans-serif. */
const LABEL_FONT = Platform.select({ web: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', default: undefined });

const TONE: Record<LampTone, { fill: string; text: string; word: string }> = {
  ok: { fill: colors.amber, text: colors.ink, word: 'OK' },
  attention: { fill: colors.urgent, text: colors.textOnInk, word: 'Needs attention' },
  offline: { fill: colors.textMuted, text: colors.textOnInk, word: 'Disconnected' },
  new: { fill: colors.ink, text: colors.textOnInk, word: 'New' },
};

function geometry(width: number, withTray: boolean) {
  const tw = width * 0.4;
  const tx = (width - tw) / 2;
  const cw = tw * 0.9;
  const cabTop = 26;
  const ch = width * 0.28;
  const ty = cabTop + ch + 12;
  const tl = width * 1.1;
  const trailerBottom = ty + tl;
  const trayTop = trailerBottom + 30;
  const height = withTray ? trayTop + TRAY_HEIGHT : trailerBottom + 30;
  return { tx, tw, ty, tl, cw, cabTop, ch, trailerBottom, trayTop, height };
}

type Geometry = ReturnType<typeof geometry>;

export function TrailerDiagram({
  lamps,
  positions,
  blinkingMac = null,
  highlightMac = null,
  draggableMacs,
  onMove,
  onPressLamp,
  showLegend = false,
}: Props) {
  const [width, setWidth] = useState(0);
  const numbers = useMemo(() => new Map(lamps.map((lamp, i) => [lamp.mac, i + 1])), [lamps]);
  const tray = lamps.filter((lamp) => !positions[lamp.mac] && draggableMacs?.has(lamp.mac));
  const g = geometry(width, tray.length > 0);

  const onLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width);

  return (
    <View>
      <View
        onLayout={onLayout}
        style={{ height: width ? g.height : 360 }}
        accessible={false}
        accessibilityLabel="Trailer diagram seen from above, truck at the top">
        {width > 0 && (
          <>
            <TruckAndTrailer width={width} g={g} />
            {tray.length > 0 && (
              <Text style={[styles.trayHint, { top: g.trayTop - 4 }]}>Drag onto the trailer where the lamp is</Text>
            )}
            {lamps.map((lamp) => {
              const placed = positions[lamp.mac];
              const trayIndex = tray.indexOf(lamp);
              if (!placed && trayIndex < 0) return null;
              const at = placed
                ? { x: g.tx + placed.x * g.tw, y: g.ty + placed.y * g.tl }
                : { x: width / 2 + (trayIndex - (tray.length - 1) / 2) * (DOT + 18), y: g.trayTop + 38 };
              return (
                <LampDot
                  key={lamp.mac}
                  lamp={lamp}
                  number={numbers.get(lamp.mac) ?? 0}
                  at={at}
                  g={g}
                  position={placed}
                  blinking={blinkingMac === lamp.mac}
                  highlighted={highlightMac === lamp.mac}
                  draggable={!!draggableMacs?.has(lamp.mac) && !!onMove}
                  onMove={onMove}
                  onPress={onPressLamp}
                />
              );
            })}
          </>
        )}
      </View>

      {showLegend && (
        <View style={styles.legend}>
          {lamps.map((lamp) => (
            <Pressable
              key={lamp.mac}
              onPress={onPressLamp ? () => onPressLamp(lamp.mac) : undefined}
              disabled={!onPressLamp}
              accessibilityRole={onPressLamp ? 'button' : undefined}
              style={({ pressed }) => [styles.legendRow, pressed && { opacity: 0.7 }]}>
              <View style={[styles.legendDot, { backgroundColor: TONE[lamp.tone].fill }]}>
                <Text style={[styles.dotText, { color: TONE[lamp.tone].text }]}>{numbers.get(lamp.mac)}</Text>
              </View>
              <Text style={styles.legendLabel} numberOfLines={1}>
                {lamp.label}
              </Text>
              <Text style={type.caption}>
                {positions[lamp.mac] ? TONE[lamp.tone].word : `Not placed · ${TONE[lamp.tone].word}`}
              </Text>
            </Pressable>
          ))}
          <View style={styles.legendRow}>
            <View style={styles.truckLight} />
            <Text style={type.caption}>Truck brake lights (wired to the truck, always there)</Text>
          </View>
        </View>
      )}
    </View>
  );
}

function TruckAndTrailer({ width, g }: { width: number; g: Geometry }) {
  const cx = (width - g.cw) / 2;
  const cabBottom = g.cabTop + g.ch;
  const wheel = { w: 8, h: 22 };
  const axles = [0.76, 0.86].map((f) => g.ty + f * g.tl);
  return (
    <Svg width={width} height={g.height} style={StyleSheet.absoluteFill} pointerEvents="none">
      <SvgText x={width / 2} y={14} fontSize={11} fontWeight="700" fontFamily={LABEL_FONT} fill={colors.textMuted} textAnchor="middle">
        FRONT
      </SvgText>
      {/* Truck cab, facing up. */}
      <Rect x={cx - 5} y={g.cabTop + g.ch * 0.22} width={5} height={10} rx={2} fill={colors.inkSoft} />
      <Rect x={cx + g.cw} y={g.cabTop + g.ch * 0.22} width={5} height={10} rx={2} fill={colors.inkSoft} />
      <Rect x={cx} y={g.cabTop} width={g.cw} height={g.ch} rx={12} fill={colors.ink} />
      <Rect x={cx + 8} y={g.cabTop + 10} width={g.cw - 16} height={g.ch * 0.22} rx={5} fill={colors.inkSoft} />
      {/* The truck's own wired brake lights: fixed, for reference. */}
      <Rect x={cx + 4} y={cabBottom - 9} width={14} height={6} rx={2} fill={colors.critical} />
      <Rect x={cx + g.cw - 18} y={cabBottom - 9} width={14} height={6} rx={2} fill={colors.critical} />
      {/* Coupling. */}
      <Line x1={width / 2} y1={cabBottom} x2={width / 2} y2={g.ty} stroke={colors.textMuted} strokeWidth={3} />
      {/* Trailer. */}
      {axles.map((y) => (
        <G key={y}>
          <Rect x={g.tx - wheel.w + 1} y={y} width={wheel.w} height={wheel.h} rx={2} fill={colors.inkSoft} />
          <Rect x={g.tx + g.tw - 1} y={y} width={wheel.w} height={wheel.h} rx={2} fill={colors.inkSoft} />
        </G>
      ))}
      <Rect x={g.tx} y={g.ty} width={g.tw} height={g.tl} rx={6} fill={colors.surface} stroke={colors.border} strokeWidth={2} />
      <Line
        x1={width / 2}
        y1={g.ty + 12}
        x2={width / 2}
        y2={g.trailerBottom - 12}
        stroke={colors.border}
        strokeWidth={1}
        strokeDasharray="6 6"
      />
      <SvgText x={g.tx - 16} y={g.ty + g.tl / 2} fontSize={11} fontWeight="700" fontFamily={LABEL_FONT} fill={colors.textMuted} textAnchor="middle">
        L
      </SvgText>
      <SvgText x={g.tx + g.tw + 16} y={g.ty + g.tl / 2} fontSize={11} fontWeight="700" fontFamily={LABEL_FONT} fill={colors.textMuted} textAnchor="middle">
        R
      </SvgText>
      <SvgText x={width / 2} y={g.trailerBottom + 18} fontSize={11} fontWeight="700" fontFamily={LABEL_FONT} fill={colors.textMuted} textAnchor="middle">
        REAR
      </SvgText>
      <Circle cx={width / 2} cy={g.ty + 14} r={4} fill={colors.border} />
    </Svg>
  );
}

function LampDot({
  lamp,
  number,
  at,
  g,
  position,
  blinking,
  highlighted,
  draggable,
  onMove,
  onPress,
}: {
  lamp: DiagramLamp;
  number: number;
  at: { x: number; y: number };
  g: Geometry;
  position: LampPosition | undefined;
  blinking: boolean;
  highlighted: boolean;
  draggable: boolean;
  onMove?: (mac: Mac, position: LampPosition) => void;
  onPress?: (mac: Mac) => void;
}) {
  const size = highlighted ? DOT + 8 : DOT;
  const tone = TONE[lamp.tone];
  const [pan] = useState(() => new Animated.ValueXY());
  const [dragging, setDragging] = useState(false);
  // Latest values for the drag handlers. The handlers are created once: rebuilding them mid-drag (live
  // status re-renders every second) would reset the gesture.
  const latest = useRef({ at, g, onMove, onPress, mac: lamp.mac });
  useEffect(() => {
    latest.current = { at, g, onMove, onPress, mac: lamp.mac };
  });

  const responder = useMemo(
    () =>
      // `latest.current` is read only inside the gesture callbacks, never during render; the rule can't
      // tell that PanResponder calls them later.
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponderCapture: () => true,
        // Phones: keep the drag when the screen's scroll view asks for the touch. Web: a page that has
        // started scrolling can't be stopped, and refusing only logs "ScrollView doesn't take rejection
        // well"; `touchAction: 'none'` on the dot (DRAG_WEB) stops the browser scrolling from it instead.
        onPanResponderTerminationRequest: () => Platform.OS === 'web',
        onShouldBlockNativeResponder: () => true,
        onPanResponderGrant: () => setDragging(true),
        onPanResponderMove: Animated.event([null, { dx: pan.x, dy: pan.y }], { useNativeDriver: false }),
        onPanResponderRelease: (_e, { dx, dy }) => {
          setDragging(false);
          pan.setValue({ x: 0, y: 0 });
          const { at: start, g, onMove, onPress, mac } = latest.current;
          if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return onPress?.(mac);
          const px = start.x + dx;
          const py = start.y + dy;
          const inside =
            px >= g.tx - DROP_SLACK &&
            px <= g.tx + g.tw + DROP_SLACK &&
            py >= g.ty - DROP_SLACK &&
            py <= g.trailerBottom + DROP_SLACK;
          // Dropped away from the trailer: it goes back where it was.
          if (inside) onMove?.(mac, clampPosition({ x: (px - g.tx) / g.tw, y: (py - g.ty) / g.tl }));
        },
        onPanResponderTerminate: () => {
          setDragging(false);
          pan.setValue({ x: 0, y: 0 });
        },
      }),
    [pan],
  );

  // Blinks with the real lamp: 2 Hz while FLASH is on.
  const [opacity] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (!blinking) {
      opacity.setValue(1);
      return;
    }
    const native = Platform.OS !== 'web';
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.15, duration: BLINK_HALF_MS, useNativeDriver: native }),
        Animated.timing(opacity, { toValue: 1, duration: BLINK_HALF_MS, useNativeDriver: native }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [blinking, opacity]);

  const description = `${number}. ${lamp.label}, ${describePosition(position)}, ${tone.word}${blinking ? ', blinking now' : ''}`;
  const body = (
    <Animated.View
      style={[
        styles.dot,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: tone.fill,
          opacity,
          borderColor: blinking ? colors.amber : highlighted ? colors.ink : colors.surface,
          borderWidth: blinking || highlighted ? 3 : 2,
        },
      ]}>
      <Text style={[styles.dotText, { color: tone.text }]}>{number}</Text>
    </Animated.View>
  );

  const place = { left: at.x - size / 2, top: at.y - size / 2, zIndex: dragging ? 10 : highlighted ? 2 : 1 };

  if (!draggable) {
    return (
      <Pressable
        onPress={onPress ? () => onPress(lamp.mac) : undefined}
        disabled={!onPress}
        hitSlop={8}
        accessibilityRole={onPress ? 'button' : undefined}
        accessibilityLabel={description}
        style={[styles.place, place]}>
        {blinking && <View style={[styles.halo, { width: size + 16, height: size + 16, borderRadius: (size + 16) / 2 }]} />}
        {body}
      </Pressable>
    );
  }

  return (
    <Animated.View
      {...responder.panHandlers}
      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
      accessible
      accessibilityLabel={`${description}. Drag to move it.`}
      style={[styles.place, place, DRAG_WEB, { transform: pan.getTranslateTransform() }, dragging && styles.lifted]}>
      {blinking && <View style={[styles.halo, { width: size + 16, height: size + 16, borderRadius: (size + 16) / 2 }]} />}
      {body}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  place: { position: 'absolute', alignItems: 'center', justifyContent: 'center' },
  dot: { alignItems: 'center', justifyContent: 'center' },
  dotText: { fontSize: 12, fontWeight: '800' },
  halo: { position: 'absolute', backgroundColor: colors.amberSoft },
  // No transform here: it would replace the drag's translate.
  lifted: { shadowColor: colors.ink, shadowOpacity: 0.3, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }, elevation: 6 },
  trayHint: { position: 'absolute', left: 0, right: 0, textAlign: 'center', ...type.caption },
  legend: { marginTop: 12, gap: 2 },
  legendRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  legendDot: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  legendLabel: { flex: 1, fontSize: 14, fontWeight: '600', color: colors.text },
  truckLight: { width: 22, height: 8, borderRadius: radius.sm / 4, backgroundColor: colors.critical },
});

/** Diagram lamps from the trailer's lamp list and live status: tone is the status, with a word in the legend. */
export function toDiagramLamps(lamps: PairedLamp[], statuses: Record<string, LampStatus>): DiagramLamp[] {
  return lamps.map((lamp) => ({
    mac: lamp.mac,
    label: lamp.label,
    tone: lampDisconnected(lamp, statuses[lamp.mac])
      ? 'offline'
      : lampNeedsAttention(lamp, statuses[lamp.mac])
        ? 'attention'
        : 'ok',
  }));
}
