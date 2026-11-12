-- Lets a signed-in user delete their own account. Their equipment is removed with it (on delete cascade).
-- Runs as the function owner because clients can't write to auth.users directly.
create function public.delete_my_account()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from auth.users where id = (select auth.uid());
$$;

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
