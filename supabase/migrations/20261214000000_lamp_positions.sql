-- Where each lamp sits on the app's top-down trailer diagram. The in-cab module stores lamps without a
-- position (the protocol has no field for it), so the app keeps positions here, by ICM serial + lamp MAC.
-- x: 0 = trailer's left side, 1 = right side. y: 0 = front (by the truck), 1 = rear.
-- Per user for now; moves to the company's trailers with company accounts (HANDOFF M2/M3).
create table public.lamp_positions (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  icm_serial text not null check (icm_serial ~* '^([0-9a-f]{2}:){5}[0-9a-f]{2}$'),
  lamp_mac text not null check (lamp_mac ~* '^([0-9a-f]{2}:){5}[0-9a-f]{2}$'),
  x real not null check (x between 0 and 1),
  y real not null check (y between 0 and 1),
  updated_at timestamptz not null default now(),
  primary key (user_id, icm_serial, lamp_mac)
);

-- The primary key's index leads with user_id, so it also serves the policies below.

alter table public.lamp_positions enable row level security;

revoke all on table public.lamp_positions from anon, authenticated;
grant select, insert, update, delete on table public.lamp_positions to authenticated;

create policy "Users can read their own lamp positions"
on public.lamp_positions for select
to authenticated
using ( (select auth.uid()) = user_id );

create policy "Users can add their own lamp positions"
on public.lamp_positions for insert
to authenticated
with check ( (select auth.uid()) = user_id );

create policy "Users can move their own lamp positions"
on public.lamp_positions for update
to authenticated
using ( (select auth.uid()) = user_id )
with check ( (select auth.uid()) = user_id );

create policy "Users can delete their own lamp positions"
on public.lamp_positions for delete
to authenticated
using ( (select auth.uid()) = user_id );
