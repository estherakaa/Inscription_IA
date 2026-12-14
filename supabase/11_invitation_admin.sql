begin;

alter table public.admins add column activation_requise boolean not null default true;
update public.admins set activation_requise = mot_de_passe_initial_hash is not null;

create or replace function public.preparer_activation_admin()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  select nullif(encrypted_password, '') into new.mot_de_passe_initial_hash
  from auth.users where id = new.user_id;
  if new.mot_de_passe_initial_hash is not null
    and new.mot_de_passe_initial_hash !~ '^\$2[aby]\$'
  then
    raise exception 'MOT_DE_PASSE_INITIAL_INVALIDE';
  end if;
  new.activation_requise := true;
  return new;
end
$$;

create or replace function public.est_admin()
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select exists (
    select 1 from public.admins a join auth.sessions s on s.user_id = a.user_id
    where a.user_id = auth.uid() and not a.activation_requise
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
  select case when a.activation_requise and a.mot_de_passe_initial_hash is null then 'activation_initiale'
    when a.activation_requise then 'activation'
    else a.role end
  from public.admins a join auth.sessions s on s.user_id = a.user_id
  where a.user_id = auth.uid() and s.id::text = auth.jwt()->>'session_id'
    and (s.not_after is null or s.not_after > now())
$$;

create or replace function public.activer_admin(p_mot_de_passe text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_initial text;
  v_actuel text;
  v_requise boolean;
begin
  select a.mot_de_passe_initial_hash, u.encrypted_password, a.activation_requise
    into v_initial, v_actuel, v_requise
  from public.admins a join auth.users u on u.id = a.user_id
    join auth.sessions s on s.user_id = a.user_id
  where a.user_id = auth.uid()
    and s.id::text = auth.jwt()->>'session_id'
    and (s.not_after is null or s.not_after > now())
  for update of a, u;
  if not found then raise exception 'ACCES_REFUSE'; end if;
  if not v_requise then return true; end if;
  if p_mot_de_passe is null or char_length(p_mot_de_passe) < 12
    or octet_length(p_mot_de_passe) > 72 or v_actuel is null
    or v_actuel !~ '^\$2[aby]\$'
  then return false; end if;
  if extensions.crypt(p_mot_de_passe, v_actuel) <> v_actuel
    or (v_initial is not null and extensions.crypt(p_mot_de_passe, v_initial) = v_initial)
  then return false; end if;
  update public.admins set mot_de_passe_initial_hash = null, activation_requise = false
  where user_id = auth.uid();
  return true;
end
$$;

commit;
