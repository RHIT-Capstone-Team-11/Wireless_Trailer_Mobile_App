// Lamp positions on the trailer diagram, saved in Supabase (public.lamp_positions) by ICM serial + lamp
// MAC. Moves show straight away and save in the background; a failed save puts the lamp back.
import { useEffect, useSyncExternalStore } from 'react';

import type { Mac } from '@/icm/messages';
import { supabase } from '@/lib/supabase';

import { clampPosition, type LampPosition } from './layout';

export type Positions = Record<Mac, LampPosition>;

type Entry = { positions: Positions; loaded: boolean; error: string | null };

const EMPTY: Entry = { positions: {}, loaded: false, error: null };
const cache = new Map<string, Entry>();
const loading = new Set<string>();
const listeners = new Set<() => void>();

function set(serial: string, entry: Entry) {
  cache.set(serial, entry);
  listeners.forEach((listener) => listener());
}

const get = (serial: string) => cache.get(serial) ?? EMPTY;

async function load(serial: string) {
  if (loading.has(serial)) return;
  loading.add(serial);
  const { data, error } = await supabase
    .from('lamp_positions')
    .select('lamp_mac, x, y')
    .eq('icm_serial', serial);
  loading.delete(serial);
  if (error) {
    console.warn("Couldn't load lamp positions:", error.message);
    // PGRST205: the table doesn't exist (supabase/migrations/20261214000000_lamp_positions.sql not run).
    const message =
      error.code === 'PGRST205'
        ? "The lamp layout isn't set up in the cloud yet. Ask your admin to run the lamp_positions migration."
        : "Couldn't load the lamp layout. Check your connection.";
    return set(serial, { ...get(serial), loaded: true, error: message });
  }
  const positions: Positions = {};
  for (const row of data ?? []) positions[row.lamp_mac as Mac] = { x: Number(row.x), y: Number(row.y) };
  // Moves made while loading win over what was loaded.
  set(serial, { positions: { ...positions, ...get(serial).positions }, loaded: true, error: null });
}

/** Loads the trailer's positions again, e.g. after a failed load ("Try again"). */
export function reloadLampPositions(serial: string) {
  set(serial, { ...get(serial), loaded: false, error: null });
  void load(serial);
}

/**
 * The trailer's lamp positions, loaded from the cloud on first use, and again each time a screen
 * showing them opens after a failed load. Empty while signed out or with no serial.
 */
export function useLampPositions(serial: string | null | undefined): Entry {
  useEffect(() => {
    const entry = serial ? cache.get(serial) : undefined;
    if (serial && (!entry?.loaded || entry.error)) void load(serial);
  }, [serial]);
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => (serial ? get(serial) : EMPTY),
  );
}

/** Moves (or first places) a lamp. Resolves to an error message, or null once saved. */
export async function placeLamp(serial: string, mac: Mac, position: LampPosition): Promise<string | null> {
  const before = get(serial);
  const next = clampPosition(position);
  set(serial, { ...before, positions: { ...before.positions, [mac]: next } });

  const { error } = await supabase
    .from('lamp_positions')
    .upsert(
      { icm_serial: serial, lamp_mac: mac, x: next.x, y: next.y, updated_at: new Date().toISOString() },
      { onConflict: 'user_id,icm_serial,lamp_mac' },
    );
  if (!error) return null;

  console.warn("Couldn't save the lamp position:", error.message);
  const now = get(serial);
  const positions = { ...now.positions };
  if (before.positions[mac]) positions[mac] = before.positions[mac];
  else delete positions[mac];
  set(serial, { ...now, positions });
  return "Couldn't save where the lamp is. Check your connection and try again.";
}

/** Forgets removed lamps' positions, so a reused lamp starts unplaced. */
export async function forgetLamps(serial: string, macs: Mac[]) {
  if (macs.length === 0) return;
  const now = get(serial);
  const positions = { ...now.positions };
  macs.forEach((mac) => delete positions[mac]);
  set(serial, { ...now, positions });
  const { error } = await supabase.from('lamp_positions').delete().eq('icm_serial', serial).in('lamp_mac', macs);
  if (error) console.warn("Couldn't forget lamp positions:", error.message);
}
