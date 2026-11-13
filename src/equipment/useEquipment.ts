import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';

import { deleteEquipment, listEquipment, pairEquipment, type Equipment } from './api';

function messageFrom(e: unknown) {
  return e instanceof Error ? e.message : 'Something went wrong. Try again.';
}

/** The signed-in user's equipment, reloaded whenever the screen regains focus. */
export function useEquipment() {
  const [items, setItems] = useState<Equipment[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setItems(await listEquipment());
      setError(null);
    } catch (e) {
      setError(messageFrom(e));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );

  const remove = useCallback(async (id: string) => {
    try {
      await deleteEquipment(id);
      setItems((current) => current.filter((item) => item.id !== id));
      setError(null);
    } catch (e) {
      setError(messageFrom(e));
    }
  }, []);

  const pair = useCallback(async (id: string, bleDeviceId: string, bleDeviceName: string) => {
    try {
      await pairEquipment(id, bleDeviceId, bleDeviceName);
      setItems((current) => current.map((item) => (item.id === id ? { ...item, bleDeviceId, bleDeviceName } : item)));
      setError(null);
    } catch (e) {
      setError(messageFrom(e));
    }
  }, []);

  return { items, isLoading, error, refresh, remove, pair };
}
