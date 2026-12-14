begin;

alter table public.admins add column mot_de_passe_initial_hash text;

create function public.preparer_activation_admin()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  select encrypted_password into new.mot_de_passe_initial_hash
  from auth.users where id = new.user_id;
  if new.mot_de_passe_initial_hash is null
    or new.mot_de_passe_initial_hash !~ '^\$2[aby]\$'
  then
    raise exception 'MOT_DE_PASSE_INITIAL_INVALIDE';
  end if;
  return new;
end
$$;

create trigger preparer_activation_admin
before insert on public.admins
for each row execute function public.preparer_activation_admin();

create or replace function public.est_admin()
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select exists (
    select 1 from public.admins a join auth.sessions s on s.user_id = a.user_id
    where a.user_id = auth.uid() and a.mot_de_passe_initial_hash is null
      and s.id::text = auth.jwt()->>'session_id'
      and (s.not_after is null or s.not_after > now())
  )
$$;

create or replace function public.mon_role_admin()
returns text
language sql
stable
security definer
set search_path = public, extensions
as $$
  select case when mot_de_passe_initial_hash is not null then 'activation'
    else role end
  from public.admins a join auth.sessions s on s.user_id = a.user_id
  where a.user_id = auth.uid() and s.id::text = auth.jwt()->>'session_id'
    and (s.not_after is null or s.not_after > now())
$$;

create function public.activer_admin(p_mot_de_passe text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_initial text;
  v_actuel text;
begin
  select a.mot_de_passe_initial_hash, u.encrypted_password
    into v_initial, v_actuel
  from public.admins a join auth.users u on u.id = a.user_id
    join auth.sessions s on s.user_id = a.user_id
  where a.user_id = auth.uid()
    and s.id::text = auth.jwt()->>'session_id'
    and (s.not_after is null or s.not_after > now())
  for update of a, u;
  if not found then raise exception 'ACCES_REFUSE'; end if;
  if v_initial is null then return true; end if;
  if p_mot_de_passe is null or char_length(p_mot_de_passe) < 12
    or octet_length(p_mot_de_passe) > 72 or v_actuel is null
    or v_actuel !~ '^\$2[aby]\$'
  then return false; end if;
  if extensions.crypt(p_mot_de_passe, v_actuel) <> v_actuel
    or extensions.crypt(p_mot_de_passe, v_initial) = v_initial
  then return false; end if;
  update public.admins set mot_de_passe_initial_hash = null
  where user_id = auth.uid();
  return true;
end
$$;

revoke all on function public.preparer_activation_admin() from public, anon, authenticated;
revoke all on function public.activer_admin(text) from public, anon, authenticated;
grant execute on function public.activer_admin(text) to authenticated;

commit;
