begin;

alter table public.admins add column activation_par_lien boolean not null default false;

create or replace function public.mon_role_admin()
returns text
language sql
stable
security definer
set search_path = public, extensions
as $$
  select case when a.activation_requise and (a.activation_par_lien or a.mot_de_passe_initial_hash is null)
    then 'activation_initiale'
    when a.activation_requise then 'activation'
    else a.role end
  from public.admins a join auth.sessions s on s.user_id = a.user_id
  where a.user_id = auth.uid() and s.id::text = auth.jwt()->>'session_id'
    and (s.not_after is null or s.not_after > now())
$$;

commit;
