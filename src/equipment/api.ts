import { supabase } from '@/lib/supabase';

/** One trailer and the in-cab module that travels with it. Stored in the `equipment` table. */
export type Equipment = {
  id: string;
  name: string;
  /** Null until the trailer is linked to its in-cab module over Bluetooth. */
  bleDeviceId: string | null;
  bleDeviceName: string | null;
};

export type NewEquipment = Omit<Equipment, 'id'>;

type EquipmentRow = {
  id: string;
  name: string;
  ble_device_id: string | null;
  ble_device_name: string | null;
};

const COLUMNS = 'id, name, ble_device_id, ble_device_name';
const UNIQUE_VIOLATION = '23505';
const ALREADY_LINKED = 'That in-cab module is already linked to one of your trailers.';

function fromRow(row: EquipmentRow): Equipment {
  return {
    id: row.id,
    name: row.name,
    bleDeviceId: row.ble_device_id,
    bleDeviceName: row.ble_device_name,
  };
}

// Row-level security limits every query here to the signed-in user's rows.
export async function listEquipment(): Promise<Equipment[]> {
  const { data, error } = await supabase
    .from('equipment')
    .select(COLUMNS)
    .order('created_at', { ascending: true })
    .returns<EquipmentRow[]>();

  if (error) throw new Error(error.message);
  return data.map(fromRow);
}

export async function addEquipment(equipment: NewEquipment): Promise<void> {
  const { error } = await supabase.from('equipment').insert({
    name: equipment.name,
    ble_device_id: equipment.bleDeviceId,
    ble_device_name: equipment.bleDeviceName,
  });

  if (error?.code === UNIQUE_VIOLATION) throw new Error(ALREADY_LINKED);
  if (error) throw new Error(error.message);
}

/** Saves which in-cab module a trailer uses. */
export async function linkModule(id: string, bleDeviceId: string, bleDeviceName: string): Promise<void> {
  const { data, error } = await supabase
    .from('equipment')
    .update({ ble_device_id: bleDeviceId, ble_device_name: bleDeviceName })
    .eq('id', id)
    .select('id');

  if (error?.code === UNIQUE_VIOLATION) throw new Error(ALREADY_LINKED);
  if (error) throw new Error(error.message);
  // Row-level security skips disallowed rows silently, so no rows back means nothing was linked.
  if (data.length === 0) throw new Error("Couldn't link this trailer. Try again.");
}

export async function deleteEquipment(id: string): Promise<void> {
  const { error } = await supabase.from('equipment').delete().eq('id', id);
  if (error) throw new Error(error.message);
}
