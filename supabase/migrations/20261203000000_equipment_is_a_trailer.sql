-- One row is now one trailer and its in-cab module. The in-cab module travels with its trailer and plugs
-- into whichever truck is towing it, so a saved truck name would go stale; `name` is the trailer's name.
-- Drops the old truck and trailer name columns. Existing rows keep their `name` and linked module.
alter table public.equipment drop column truck_name;
alter table public.equipment drop column trailer_name;
