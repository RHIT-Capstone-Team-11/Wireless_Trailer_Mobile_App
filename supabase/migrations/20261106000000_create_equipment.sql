-- One row is one truck + trailer setup owned by one user.
create table public.equipment (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  truck_name text not null check (char_length(truck_name) between 1 and 60),
  trailer_name text not null check (char_length(trailer_name) between 1 and 60),
  -- Null until paired. This is the ID the phone's Bluetooth stack reports: a MAC address on Android
  -- and a per-phone UUID on iOS, so a pairing made on one iPhone won't match on another phone.
  ble_device_id text,
  ble_device_name text,
  created_at timestamptz not null default now(),
  unique (user_id, ble_device_id)
);

-- The unique constraint's index leads with user_id, so it also serves the policies below.

alter table public.equipment enable row level security;

revoke all on table public.equipment from anon, authenticated;
grant select, insert, delete on table public.equipment to authenticated;

create policy "Users can read their own equipment"
on public.equipment for select
to authenticated
using ( (select auth.uid()) = user_id );

create policy "Users can add their own equipment"
on public.equipment for insert
to authenticated
with check ( (select auth.uid()) = user_id );

create policy "Users can delete their own equipment"
on public.equipment for delete
to authenticated
using ( (select auth.uid()) = user_id );
