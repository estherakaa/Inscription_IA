begin;

create or replace function public.creer_groupe(p_membres jsonb, p_telephone_chef text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_code text;
  v_jeton text := extensions.gen_random_uuid()::text;
  v_groupe uuid;
  v_numero integer;
  v_nom text;
  v_email text;
  v_tel text;
  v_i integer;
  v_noms text[] := array[]::text[];
  v_emails text[] := array[]::text[];
begin
  perform public.expirer_reservations();
  if p_membres is null or jsonb_typeof(p_membres) <> 'array' then
    raise exception 'NOMS_INVALIDES';
  end if;
  if jsonb_array_length(p_membres) not between 1 and 3 then
    raise exception 'NOMS_INVALIDES';
  end if;
  v_tel := public.normaliser_telephone(coalesce(p_telephone_chef, ''));
  if v_tel !~ '^\+?[0-9]{9,15}$' then
    raise exception 'TELEPHONE_INVALIDE';
  end if;
  for v_i in 0..(jsonb_array_length(p_membres) - 1) loop
    v_nom := btrim(regexp_replace(coalesce(p_membres->v_i->>'nom', ''), '\s+', ' ', 'g'));
    v_email := lower(btrim(coalesce(p_membres->v_i->>'email', '')));
    if char_length(v_nom) not between 3 and 100 then raise exception 'NOMS_INVALIDES'; end if;
    if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'EMAIL_INVALIDE'; end if;
    if public.normaliser_nom(v_nom) = any(v_noms) or v_email = any(v_emails) then
      raise exception 'NOMS_IDENTIQUES';
    end if;
    v_noms := array_append(v_noms, public.normaliser_nom(v_nom));
    v_emails := array_append(v_emails, v_email);
    if exists (select 1 from public.etudiants e where e.nom_normalise = public.normaliser_nom(v_nom)) then
      raise exception 'ETUDIANT_DEJA_INSCRIT:%', v_nom;
    end if;
    if exists (select 1 from public.etudiants e where e.email = v_email) then
      raise exception 'EMAIL_DEJA_UTILISE:%', v_email;
    end if;
  end loop;

  v_code := public.generer_code();
  insert into public.groupes (code_inscription, token_hash)
  values (v_code, encode(extensions.digest(v_jeton, 'sha256'), 'hex'))
  returning id, numero into v_groupe, v_numero;
  for v_i in 0..(jsonb_array_length(p_membres) - 1) loop
    insert into public.etudiants (groupe_id, nom_complet, nom_normalise, email, telephone, role, rang)
    values (
      v_groupe,
      btrim(regexp_replace(p_membres->v_i->>'nom', '\s+', ' ', 'g')),
      public.normaliser_nom(p_membres->v_i->>'nom'),
      lower(btrim(p_membres->v_i->>'email')),
      case when v_i = 0 then v_tel else null end,
      case when v_i = 0 then 'chef' else 'membre' end,
      (v_i + 1)::smallint
    );
  end loop;
  return jsonb_build_object('code', v_code, 'jeton', v_jeton, 'numero', v_numero);
exception
  when unique_violation then
    if exists (
      select 1 from public.etudiants e
      where e.email = any(v_emails)
    ) then
      raise exception 'EMAIL_DEJA_UTILISE:%', (
        select e.email from public.etudiants e where e.email = any(v_emails) limit 1
      );
    end if;
    if exists (
      select 1 from public.etudiants e
      where e.nom_normalise = any(v_noms)
    ) then
      raise exception 'ETUDIANT_DEJA_INSCRIT:%', (
        select e.nom_complet from public.etudiants e where e.nom_normalise = any(v_noms) limit 1
      );
    end if;
    raise;
end
$$;

create or replace function public.confirmer_sujet(p_code text, p_jeton text, p_sujet_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_groupe uuid;
  v_reservation public.reservations%rowtype;
begin
  perform public.expirer_reservations();
  v_groupe := public.groupe_authentifie(p_code, p_jeton);

  if (select count(*) from public.etudiants where groupe_id = v_groupe) not between 1 and 3 then
    raise exception 'GROUPE_INCOMPLET';
  end if;

  select * into v_reservation
  from public.reservations
  where groupe_id = v_groupe and statut in ('temporaire', 'confirme')
  for update;

  if v_reservation.statut = 'confirme' then
    if v_reservation.sujet_id = p_sujet_id then
      return jsonb_build_object('reservation_id', v_reservation.id);
    end if;
    raise exception 'GROUPE_DEJA_CONFIRME';
  end if;

  if p_sujet_id is null or not exists (select 1 from public.sujets where id = p_sujet_id) then
    raise exception 'SUJET_INTROUVABLE';
  end if;

  begin
    if v_reservation.id is not null then
      update public.reservations set statut = 'annule' where id = v_reservation.id;
    end if;
    insert into public.reservations (groupe_id, sujet_id, statut, confirmed_at)
    values (v_groupe, p_sujet_id, 'confirme', now())
    returning * into v_reservation;
  exception
    when unique_violation then
      raise exception 'SUJET_INDISPONIBLE';
    when foreign_key_violation then
      raise exception 'SUJET_INTROUVABLE';
  end;

  return jsonb_build_object('reservation_id', v_reservation.id);
end
$$;

revoke all on function public.confirmer_sujet(text, text, uuid) from public, anon, authenticated;
grant execute on function public.confirmer_sujet(text, text, uuid) to anon, authenticated;

create or replace function public.admin_creer_groupe(
  p_membres jsonb, p_telephone_chef text, p_sujet_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_code text;
  v_jeton text := extensions.gen_random_uuid()::text;
  v_groupe uuid;
  v_numero integer;
  v_count integer;
  v_i integer;
  v_nom text;
  v_email text;
  v_tel text;
  v_noms text[] := array[]::text[];
  v_emails text[] := array[]::text[];
  v_contrainte text;
begin
  if not public.est_admin() then raise exception 'ACCES_REFUSE'; end if;
  perform public.expirer_reservations();
  if p_membres is null or jsonb_typeof(p_membres) <> 'array' then raise exception 'NOMS_INVALIDES'; end if;
  v_count := jsonb_array_length(p_membres);
  if v_count not between 1 and 3 then raise exception 'NOMS_INVALIDES'; end if;
  v_tel := public.normaliser_telephone(coalesce(p_telephone_chef, ''));
  if v_tel !~ '^\+?[0-9]{9,15}$' then raise exception 'TELEPHONE_INVALIDE'; end if;
  for v_i in 0..(v_count - 1) loop
    v_nom := btrim(regexp_replace(coalesce(p_membres->v_i->>'nom', ''), '\s+', ' ', 'g'));
    v_email := lower(btrim(coalesce(p_membres->v_i->>'email', '')));
    if char_length(v_nom) not between 3 and 100 then raise exception 'NOMS_INVALIDES'; end if;
    if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'EMAIL_INVALIDE'; end if;
    if public.normaliser_nom(v_nom) = any(v_noms) or v_email = any(v_emails) then raise exception 'NOMS_IDENTIQUES'; end if;
    if exists (select 1 from public.etudiants where nom_normalise = public.normaliser_nom(v_nom)) then
      raise exception 'ETUDIANT_DEJA_INSCRIT:%', v_nom;
    end if;
    if exists (select 1 from public.etudiants where email = v_email) then
      raise exception 'EMAIL_DEJA_UTILISE:%', v_email;
    end if;
    v_noms := array_append(v_noms, public.normaliser_nom(v_nom));
    v_emails := array_append(v_emails, v_email);
  end loop;
  if p_sujet_id is not null and not exists (
    select 1 from public.sujets where id = p_sujet_id and etat = 'disponible'
  ) then raise exception 'SUJET_INDISPONIBLE'; end if;
  v_code := public.generer_code();
  insert into public.groupes (code_inscription, token_hash)
  values (v_code, encode(extensions.digest(v_jeton, 'sha256'), 'hex'))
  returning id, numero into v_groupe, v_numero;
  for v_i in 0..(v_count - 1) loop
    insert into public.etudiants (groupe_id, nom_complet, nom_normalise, email, telephone, role, rang)
    values (v_groupe, btrim(regexp_replace(p_membres->v_i->>'nom', '\s+', ' ', 'g')),
      public.normaliser_nom(p_membres->v_i->>'nom'), lower(btrim(p_membres->v_i->>'email')),
      case when v_i = 0 then v_tel else null end,
      case when v_i = 0 then 'chef' else 'membre' end, (v_i + 1)::smallint);
  end loop;
  if p_sujet_id is not null then
    insert into public.reservations (groupe_id, sujet_id, statut, confirmed_at)
    values (v_groupe, p_sujet_id, 'confirme', now());
  end if;
  return jsonb_build_object('code', v_code, 'numero', v_numero, 'groupe_id', v_groupe);
exception when unique_violation then
  get stacked diagnostics v_contrainte = constraint_name;
  if v_contrainte = 'etudiants_email_key' then
    raise exception 'EMAIL_DEJA_UTILISE';
  elsif v_contrainte = 'etudiants_nom_normalise_key' then
    raise exception 'ETUDIANT_DEJA_INSCRIT';
  elsif v_contrainte = 'un_sujet_actif' then
    raise exception 'SUJET_INDISPONIBLE';
  end if;
  raise;
end
$$;

create or replace function public.admin_attribuer(p_groupe_id uuid, p_sujet_id uuid)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare v_ancienne uuid;
begin
  if not public.est_admin() then raise exception 'ACCES_REFUSE'; end if;
  perform public.expirer_reservations();
  perform 1 from public.groupes where id = p_groupe_id for update;
  if not found then raise exception 'GROUPE_INTROUVABLE'; end if;
  if (select count(*) from public.etudiants where groupe_id = p_groupe_id) not between 1 and 3 then
    raise exception 'GROUPE_INCOMPLET';
  end if;
  select id into v_ancienne from public.reservations
  where groupe_id = p_groupe_id and statut in ('temporaire', 'confirme') for update;
  if not exists (select 1 from public.sujets where id = p_sujet_id) then raise exception 'SUJET_INTROUVABLE'; end if;
  begin
    if v_ancienne is not null then update public.reservations set statut = 'annule' where id = v_ancienne; end if;
    insert into public.reservations (groupe_id, sujet_id, statut, confirmed_at)
    values (p_groupe_id, p_sujet_id, 'confirme', now());
  exception when unique_violation then raise exception 'SUJET_INDISPONIBLE';
  end;
end
$$;

commit;
