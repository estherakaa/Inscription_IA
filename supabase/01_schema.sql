create extension if not exists pgcrypto with schema extensions;
create extension if not exists unaccent with schema extensions;

create type public.statut_reservation as enum ('temporaire', 'confirme', 'expire', 'annule');
create type public.statut_demande as enum ('en_attente', 'acceptee', 'refusee');
create type public.etat_sujet as enum ('disponible', 'reserve', 'attribue');

create table public.groupes (
  id uuid primary key default extensions.gen_random_uuid(),
  numero integer generated always as identity unique,
  code_inscription text not null unique,
  token_hash text not null,
  created_at timestamptz not null default now()
);

create table public.etudiants (
  id uuid primary key default extensions.gen_random_uuid(),
  groupe_id uuid not null references public.groupes(id) on delete cascade,
  nom_complet text not null check (char_length(btrim(nom_complet)) between 3 and 100),
  nom_normalise text not null unique,
  email text not null unique
    check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  telephone text check (telephone is null or telephone ~ '^\+?[0-9]{9,15}$'),
  role text not null check (role in ('chef', 'membre')),
  rang smallint not null check (rang between 1 and 3),
  created_at timestamptz not null default now(),
  check ((rang = 1) = (role = 'chef')),
  check (role = 'chef' or telephone is null),
  check (role <> 'chef' or telephone is not null),
  constraint un_rang_par_groupe unique (groupe_id, rang) deferrable initially deferred
);

create table public.sujets (
  id uuid primary key default extensions.gen_random_uuid(),
  titre text not null check (char_length(btrim(titre)) between 3 and 200),
  description text check (description is null or char_length(description) <= 500),
  etat public.etat_sujet not null default 'disponible',
  created_at timestamptz not null default now()
);

create table public.reservations (
  id uuid primary key default extensions.gen_random_uuid(),
  groupe_id uuid not null references public.groupes(id) on delete cascade,
  sujet_id uuid not null references public.sujets(id) on delete cascade,
  statut public.statut_reservation not null default 'temporaire',
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz,
  check (statut <> 'temporaire' or expires_at is not null),
  check (statut <> 'confirme' or confirmed_at is not null)
);

create unique index un_sujet_actif on public.reservations (sujet_id)
  where statut in ('temporaire', 'confirme');
create unique index un_groupe_actif on public.reservations (groupe_id)
  where statut in ('temporaire', 'confirme');
create index idx_resa_expiration on public.reservations (expires_at)
  where statut = 'temporaire';

create table public.demandes_changement (
  id uuid primary key default extensions.gen_random_uuid(),
  groupe_id uuid not null references public.groupes(id) on delete cascade,
  ancienne_reservation_id uuid not null references public.reservations(id) on delete cascade,
  nouveau_sujet_id uuid not null references public.sujets(id) on delete cascade,
  statut public.statut_demande not null default 'en_attente',
  created_at timestamptz not null default now(),
  traitee_at timestamptz
);
create unique index un_demande_en_attente on public.demandes_changement (groupe_id)
  where statut = 'en_attente';

create table public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  nom text not null
);

create or replace function public.duree_reservation()
returns interval
language sql
immutable
set search_path = public, extensions
as $$ select interval '5 minutes' $$;

create or replace function public.normaliser_nom(p_nom text)
returns text
language sql
immutable
strict
set search_path = public, extensions
as $$
  select lower(extensions.unaccent(regexp_replace(btrim(p_nom), '\s+', ' ', 'g')))
$$;

create or replace function public.normaliser_telephone(p_telephone text)
returns text
language sql
immutable
strict
set search_path = public, extensions
as $$
  select regexp_replace(btrim(p_telephone), '[ .-]', '', 'g')
$$;

create or replace function public.generer_code()
returns text
language plpgsql
volatile
set search_path = public, extensions
as $$
declare
  v_code text;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  i integer;
begin
  loop
    v_code := 'IA-';
    for i in 1..4 loop
      v_code := v_code || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::integer, 1);
    end loop;
    exit when not exists (select 1 from public.groupes where code_inscription = v_code);
  end loop;
  return v_code;
end
$$;

create or replace function public.maj_etat_sujet(p_sujet_id uuid)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_etat public.etat_sujet;
begin
  if p_sujet_id is null or not exists (select 1 from public.sujets where id = p_sujet_id) then
    return;
  end if;

  select case
    when exists (
      select 1 from public.reservations
      where sujet_id = p_sujet_id and statut = 'confirme'
    ) then 'attribue'::public.etat_sujet
    when exists (
      select 1 from public.reservations
      where sujet_id = p_sujet_id and statut = 'temporaire'
    ) then 'reserve'::public.etat_sujet
    else 'disponible'::public.etat_sujet
  end into v_etat;

  update public.sujets
  set etat = v_etat
  where id = p_sujet_id and etat is distinct from v_etat;
end
$$;

create or replace function public.trg_maj_etat_sujet()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if tg_op = 'DELETE' then
    perform public.maj_etat_sujet(old.sujet_id);
    return old;
  elsif tg_op = 'UPDATE' then
    if old.sujet_id is distinct from new.sujet_id then
      perform public.maj_etat_sujet(old.sujet_id);
    end if;
    perform public.maj_etat_sujet(new.sujet_id);
    return new;
  end if;

  perform public.maj_etat_sujet(new.sujet_id);
  return new;
end
$$;

create trigger reservations_maj_etat_sujet
after insert or update or delete on public.reservations
for each row execute function public.trg_maj_etat_sujet();

create or replace function public.trg_normaliser_etudiant()
returns trigger
language plpgsql
set search_path = public, extensions
as $$
begin
  new.nom_complet := btrim(regexp_replace(new.nom_complet, '\s+', ' ', 'g'));
  new.nom_normalise := public.normaliser_nom(new.nom_complet);
  new.email := lower(btrim(new.email));
  if new.telephone is not null then
    new.telephone := public.normaliser_telephone(new.telephone);
  end if;
  return new;
end
$$;

create trigger etudiants_normaliser
before insert or update of nom_complet, email, telephone on public.etudiants
for each row execute function public.trg_normaliser_etudiant();

create or replace function public.trg_verifier_sujet_suppression()
returns trigger
language plpgsql
set search_path = public, extensions
as $$
begin
  if exists (
    select 1 from public.reservations
    where sujet_id = old.id and statut in ('temporaire', 'confirme')
  ) then
    raise exception 'SUJET_ATTRIBUE';
  end if;
  return old;
end
$$;

create trigger sujets_verifier_suppression
before delete on public.sujets
for each row execute function public.trg_verifier_sujet_suppression();
