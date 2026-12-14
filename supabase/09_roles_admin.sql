begin;

alter table public.admins
  add column role text not null default 'professeur'
    check (role in ('professeur', 'developpeur')),
  add constraint un_admin_par_role unique (role);

create function public.mon_role_admin()
returns text
language sql
stable
security definer
set search_path = public, extensions
as $$
  select role from public.admins where user_id = auth.uid()
$$;

revoke all on function public.mon_role_admin() from public, anon, authenticated;
grant execute on function public.mon_role_admin() to authenticated;

commit;
