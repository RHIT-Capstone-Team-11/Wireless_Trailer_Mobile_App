import { supabase } from '@/lib/supabase';

export type Equipment = {
  id: string;
  name: string;
  truckName: string;
  trailerName: string;
  /** Null until the setup is paired with a trailer over Bluetooth. */
  bleDeviceId: string | null;
  bleDeviceName: string | null;
};

export type NewEquipment = Omit<Equipment, 'id'>;

type EquipmentRow = {
  id: string;
  name: string;
  truck_name: string;
  trailer_name: string;
  ble_device_id: string | null;
  ble_device_name: string | null;
};

const COLUMNS = 'id, name, truck_name, trailer_name, ble_device_id, ble_device_name';
const UNIQUE_VIOLATION = '23505';

function fromRow(row: EquipmentRow): Equipment {
  return {
    id: row.id,
    name: row.name,
    truckName: row.truck_name,
    trailerName: row.trailer_name,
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
    truck_name: equipment.truckName,
    trailer_name: equipment.trailerName,
    ble_device_id: equipment.bleDeviceId,
    ble_device_name: equipment.bleDeviceName,
  });

  if (error?.code === UNIQUE_VIOLATION) throw new Error('That trailer is already paired with your equipment.');
  if (error) throw new Error(error.message);
}

export async function pairEquipment(id: string, bleDeviceId: string, bleDeviceName: string): Promise<void> {
  const { data, error } = await supabase
    .from('equipment')
    .update({ ble_device_id: bleDeviceId, ble_device_name: bleDeviceName })
    .eq('id', id)
    .select('id');

  if (error?.code === UNIQUE_VIOLATION) throw new Error('That module is already paired with other equipment.');
  if (error) throw new Error(error.message);
  // Row-level security skips disallowed rows silently, so no rows back means nothing was paired.
  if (data.length === 0) throw new Error("Couldn't pair this equipment. Try again.");
}

export async function deleteEquipment(id: string): Promise<void> {
  const { error } = await supabase.from('equipment').delete().eq('id', id);
  if (error) throw new Error(error.message);
}
