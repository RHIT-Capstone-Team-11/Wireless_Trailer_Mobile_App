-- Lets people pair saved equipment with a module later.
-- Only the Bluetooth columns can change; names stay as entered.
grant update (ble_device_id, ble_device_name) on public.equipment to authenticated;

create policy "Users can update their own equipment"
  on public.equipment for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
