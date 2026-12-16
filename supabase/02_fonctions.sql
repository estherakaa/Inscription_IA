create or replace function public.expirer_reservations()
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  update public.reservations
  set statut = 'expire'
  where statut = 'temporaire' and expires_at <= now();
end
$$;

create or replace function public.groupe_authentifie(p_code text, p_jeton text)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_id uuid;
begin
  select id into v_id
  from public.groupes
  where code_inscription = upper(btrim(p_code))
    and token_hash = encode(extensions.digest(p_jeton, 'sha256'), 'hex')
  for update;
  if v_id is null then
    raise exception 'ACCES_REFUSE';
  end if;
  return v_id;
end
$$;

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

create or replace function public.etat_groupe(p_code text, p_jeton text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_groupe uuid;
  v_resultat jsonb;
begin
  perform public.expirer_reservations();
  v_groupe := public.groupe_authentifie(p_code, p_jeton);
  select jsonb_build_object(
    'numero', g.numero,
    'code', g.code_inscription,
    'created_at', g.created_at,
    'membres', coalesce((
      select jsonb_agg(jsonb_build_object(
        'nom', e.nom_complet, 'email', e.email, 'role', e.role, 'rang', e.rang,
        'telephone_masque', case when e.telephone is null then null
          else repeat('•', greatest(length(e.telephone) - 3, 0)) || right(e.telephone, 3) end
      ) order by e.rang)
      from public.etudiants e where e.groupe_id = g.id
    ), '[]'::jsonb),
    'reservation', (
      select jsonb_build_object(
        'id', r.id, 'sujet_id', r.sujet_id, 'sujet', s.titre,
        'statut', r.statut, 'expires_at', r.expires_at, 'confirmed_at', r.confirmed_at
      )
      from public.reservations r join public.sujets s on s.id = r.sujet_id
      where r.groupe_id = g.id and r.statut in ('temporaire', 'confirme')
      order by r.created_at desc limit 1
    ),
    'demande', (
      select jsonb_build_object('id', d.id, 'sujet_id', d.nouveau_sujet_id,
        'sujet', s.titre, 'statut', d.statut)
      from public.demandes_changement d
      join public.sujets s on s.id = d.nouveau_sujet_id
      where d.groupe_id = g.id and d.statut = 'en_attente'
      limit 1
    ),
    'maintenant', now()
  ) into v_resultat
  from public.groupes g where g.id = v_groupe;
  return v_resultat;
end
$$;

create or replace function public.reserver_sujet(p_code text, p_jeton text, p_sujet_id uuid)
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
  select * into v_reservation from public.reservations
    where groupe_id = v_groupe and statut in ('temporaire', 'confirme')
    for update;
  if found and v_reservation.statut = 'confirme' then raise exception 'GROUPE_DEJA_CONFIRME'; end if;
  if not exists (select 1 from public.sujets where id = p_sujet_id) then raise exception 'SUJET_INTROUVABLE'; end if;
  if found and v_reservation.sujet_id = p_sujet_id then
    return jsonb_build_object('reservation_id', v_reservation.id,
      'sujet_id', p_sujet_id, 'statut', v_reservation.statut,
      'expires_at', v_reservation.expires_at, 'maintenant', now());
  end if;
  begin
    if v_reservation.id is not null then
      update public.reservations set statut = 'annule' where id = v_reservation.id;
    end if;
    insert into public.reservations (groupe_id, sujet_id, statut, expires_at)
    values (v_groupe, p_sujet_id, 'temporaire', now() + public.duree_reservation())
    returning * into v_reservation;
  exception when unique_violation then
    raise exception 'SUJET_INDISPONIBLE';
  end;
  return jsonb_build_object('reservation_id', v_reservation.id,
    'sujet_id', p_sujet_id, 'statut', v_reservation.statut,
    'expires_at', v_reservation.expires_at, 'maintenant', now());
end
$$;

create or replace function public.confirmer_reservation(p_code text, p_jeton text)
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
  select * into v_reservation from public.reservations
    where groupe_id = v_groupe and statut = 'temporaire'
    for update;
  if not found then
    if exists (select 1 from public.reservations where groupe_id = v_groupe and statut = 'expire') then
      raise exception 'RESERVATION_EXPIREE';
    end if;
    raise exception 'AUCUNE_RESERVATION';
  end if;
  if v_reservation.expires_at <= now() then
    update public.reservations set statut = 'expire' where id = v_reservation.id;
    raise exception 'RESERVATION_EXPIREE';
  end if;
  update public.reservations
  set statut = 'confirme', confirmed_at = now(), expires_at = null
  where id = v_reservation.id
  returning * into v_reservation;
  return jsonb_build_object('code', upper(btrim(p_code)),
    'reservation_id', v_reservation.id, 'maintenant', now());
end
$$;

create or replace function public.annuler_reservation(p_code text, p_jeton text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_groupe uuid;
begin
  perform public.expirer_reservations();
  v_groupe := public.groupe_authentifie(p_code, p_jeton);
  update public.reservations set statut = 'annule'
  where groupe_id = v_groupe and statut = 'temporaire';
  if not found then raise exception 'AUCUNE_RESERVATION'; end if;
  return jsonb_build_object('annule', true, 'maintenant', now());
end
$$;

create or replace function public.demander_changement(p_code text, p_jeton text, p_sujet_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_groupe uuid;
  v_reservation public.reservations%rowtype;
  v_demande uuid;
begin
  perform public.expirer_reservations();
  v_groupe := public.groupe_authentifie(p_code, p_jeton);
  select * into v_reservation from public.reservations
    where groupe_id = v_groupe and statut = 'confirme' for update;
  if not found then raise exception 'PAS_CONFIRME'; end if;
  if not exists (select 1 from public.sujets where id = p_sujet_id) then raise exception 'SUJET_INTROUVABLE'; end if;
  if p_sujet_id = v_reservation.sujet_id then raise exception 'SUJET_INDISPONIBLE'; end if;
  if not exists (
    select 1 from public.sujets s
    where s.id = p_sujet_id and s.etat = 'disponible'
  ) or exists (
    select 1 from public.reservations r
    where r.sujet_id = p_sujet_id and r.statut in ('temporaire', 'confirme')
  ) then raise exception 'SUJET_INDISPONIBLE'; end if;
  insert into public.demandes_changement
    (groupe_id, ancienne_reservation_id, nouveau_sujet_id)
  values (v_groupe, v_reservation.id, p_sujet_id)
  returning id into v_demande;
  return jsonb_build_object('demande_id', v_demande);
exception when unique_violation then
  raise exception 'DEMANDE_DEJA_EN_ATTENTE';
end
$$;

create or replace function public.admin_creer_sujet(p_titre text, p_description text default null)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare v_id uuid;
begin
  if not public.est_admin() then raise exception 'ACCES_REFUSE'; end if;
  perform public.expirer_reservations();
  insert into public.sujets (titre, description)
  values (btrim(p_titre), nullif(btrim(p_description), ''))
  returning id into v_id;
  return v_id;
end
$$;

create or replace function public.admin_modifier_sujet(p_id uuid, p_titre text, p_description text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not public.est_admin() then raise exception 'ACCES_REFUSE'; end if;
  perform public.expirer_reservations();
  update public.sujets set titre = btrim(p_titre), description = nullif(btrim(p_description), '')
  where id = p_id;
  if not found then raise exception 'SUJET_INTROUVABLE'; end if;
end
$$;

create or replace function public.admin_supprimer_sujet(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not public.est_admin() then raise exception 'ACCES_REFUSE'; end if;
  perform public.expirer_reservations();
  if exists (select 1 from public.reservations
      where sujet_id = p_id and statut in ('temporaire', 'confirme')) then
    raise exception 'SUJET_ATTRIBUE';
  end if;
  update public.demandes_changement
  set statut = 'refusee', traitee_at = now()
  where nouveau_sujet_id = p_id and statut = 'en_attente';
  delete from public.sujets where id = p_id;
  if not found then raise exception 'SUJET_INTROUVABLE'; end if;
end
$$;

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

create or replace function public.admin_liberer(p_groupe_id uuid)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not public.est_admin() then raise exception 'ACCES_REFUSE'; end if;
  perform public.expirer_reservations();
  update public.reservations set statut = 'annule'
  where groupe_id = p_groupe_id and statut in ('temporaire', 'confirme');
  if not found then raise exception 'AUCUNE_RESERVATION'; end if;
end
$$;

create or replace function public.admin_dissoudre_groupe(p_groupe_id uuid)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not public.est_admin() then raise exception 'ACCES_REFUSE'; end if;
  perform public.expirer_reservations();
  delete from public.groupes where id = p_groupe_id;
  if not found then raise exception 'GROUPE_INTROUVABLE'; end if;
end
$$;

create or replace function public.admin_ajouter_etudiant(p_groupe_id uuid, p_nom text, p_email text)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare v_rang smallint; v_id uuid; v_nom text; v_email text; v_contrainte text;
begin
  if not public.est_admin() then raise exception 'ACCES_REFUSE'; end if;
  perform public.expirer_reservations();
  perform 1 from public.groupes where id = p_groupe_id for update;
  if not found then raise exception 'GROUPE_INTROUVABLE'; end if;
  v_nom := btrim(regexp_replace(coalesce(p_nom, ''), '\s+', ' ', 'g'));
  v_email := lower(btrim(coalesce(p_email, '')));
  if char_length(v_nom) not between 3 and 100 then raise exception 'NOMS_INVALIDES'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'EMAIL_INVALIDE'; end if;
  select x into v_rang from generate_series(1, 3) x
  where not exists (select 1 from public.etudiants e where e.groupe_id = p_groupe_id and e.rang = x)
  order by x limit 1;
  if v_rang is null then raise exception 'GROUPE_COMPLET'; end if;
  insert into public.etudiants (groupe_id, nom_complet, nom_normalise, email, role, rang)
  values (p_groupe_id, v_nom, public.normaliser_nom(v_nom), v_email, 'membre', v_rang)
  returning id into v_id;
  return v_id;
exception
  when unique_violation then
    get stacked diagnostics v_contrainte = constraint_name;
    if v_contrainte = 'etudiants_email_key' then
      raise exception 'EMAIL_DEJA_UTILISE:%', v_email;
    elsif v_contrainte = 'etudiants_nom_normalise_key' then
      raise exception 'ETUDIANT_DEJA_INSCRIT:%', v_nom;
    end if;
    raise;
end
$$;

create or replace function public.admin_modifier_etudiant(
  p_etudiant_id uuid, p_nom text, p_email text, p_telephone text
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare v_role text; v_nom text; v_email text; v_tel text;
begin
  if not public.est_admin() then raise exception 'ACCES_REFUSE'; end if;
  perform public.expirer_reservations();
  select role into v_role from public.etudiants where id = p_etudiant_id for update;
  if not found then raise exception 'ETUDIANT_INTROUVABLE'; end if;
  v_nom := btrim(regexp_replace(coalesce(p_nom, ''), '\s+', ' ', 'g'));
  v_email := lower(btrim(coalesce(p_email, '')));
  if char_length(v_nom) not between 3 and 100 then raise exception 'NOMS_INVALIDES'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'EMAIL_INVALIDE'; end if;
  if v_role = 'chef' then
    v_tel := public.normaliser_telephone(coalesce(p_telephone, ''));
    if v_tel !~ '^\+?[0-9]{9,15}$' then raise exception 'TELEPHONE_INVALIDE'; end if;
  else
    v_tel := null;
  end if;
  update public.etudiants set nom_complet = v_nom, email = v_email, telephone = v_tel
  where id = p_etudiant_id;
exception
  when unique_violation then
    if exists (select 1 from public.etudiants where id <> p_etudiant_id and email = lower(btrim(p_email))) then
      raise exception 'EMAIL_DEJA_UTILISE:%', lower(btrim(p_email));
    end if;
    raise exception 'ETUDIANT_DEJA_INSCRIT:%', p_nom;
end
$$;

create or replace function public.admin_retirer_etudiant(p_etudiant_id uuid)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare v_groupe uuid; v_role text; v_count integer;
begin
  if not public.est_admin() then raise exception 'ACCES_REFUSE'; end if;
  perform public.expirer_reservations();
  select groupe_id, role into v_groupe, v_role
  from public.etudiants where id = p_etudiant_id for update;
  if not found then raise exception 'ETUDIANT_INTROUVABLE'; end if;
  perform 1 from public.groupes where id = v_groupe for update;
  select count(*) into v_count from public.etudiants where groupe_id = v_groupe;
  if v_role = 'chef' and v_count > 1 then raise exception 'CHEF_A_REMPLACER'; end if;
  delete from public.etudiants where id = p_etudiant_id;
  if v_count = 1 then delete from public.groupes where id = v_groupe; end if;
end
$$;

create or replace function public.admin_deplacer_etudiant(p_etudiant_id uuid, p_groupe_cible_id uuid)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_source uuid; v_role text; v_cible uuid; v_rang smallint; v_count integer;
begin
  if not public.est_admin() then raise exception 'ACCES_REFUSE'; end if;
  perform public.expirer_reservations();
  select groupe_id, role into v_source, v_role from public.etudiants
    where id = p_etudiant_id for update;
  if not found then raise exception 'ETUDIANT_INTROUVABLE'; end if;
  if v_source = p_groupe_cible_id then raise exception 'GROUPE_CIBLE_INVALIDE'; end if;
  if v_role = 'chef' and (select count(*) from public.etudiants where groupe_id = v_source) > 1 then
    raise exception 'CHEF_A_REMPLACER';
  end if;
  perform 1 from public.groupes where id in (v_source, p_groupe_cible_id) order by id for update;
  select x into v_rang from generate_series(2, 3) x
  where not exists (select 1 from public.etudiants e where e.groupe_id = p_groupe_cible_id and e.rang = x)
  order by x limit 1;
  if v_rang is null then raise exception 'GROUPE_COMPLET'; end if;
  select count(*) into v_count from public.etudiants where groupe_id = v_source;
  update public.etudiants
  set groupe_id = p_groupe_cible_id, rang = v_rang, role = 'membre', telephone = null
  where id = p_etudiant_id;
  if v_count = 1 then delete from public.groupes where id = v_source; end if;
end
$$;

create or replace function public.admin_definir_chef(p_etudiant_id uuid, p_telephone text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare v_groupe uuid; v_ancien uuid; v_rang smallint; v_tel text;
begin
  if not public.est_admin() then raise exception 'ACCES_REFUSE'; end if;
  perform public.expirer_reservations();
  v_tel := public.normaliser_telephone(coalesce(p_telephone, ''));
  if v_tel !~ '^\+?[0-9]{9,15}$' then raise exception 'TELEPHONE_INVALIDE'; end if;
  select groupe_id, rang into v_groupe, v_rang from public.etudiants
  where id = p_etudiant_id and role = 'membre' for update;
  if not found then raise exception 'ETUDIANT_INTROUVABLE'; end if;
  select id into v_ancien from public.etudiants
  where groupe_id = v_groupe and role = 'chef' for update;
  set constraints un_rang_par_groupe deferred;
  update public.etudiants
  set role = 'membre', rang = v_rang, telephone = null
  where id = v_ancien;
  update public.etudiants
  set role = 'chef', rang = 1, telephone = v_tel
  where id = p_etudiant_id;
end
$$;

create or replace function public.admin_traiter_demande(p_demande_id uuid, p_accepter boolean)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_demande public.demandes_changement%rowtype;
  v_groupe uuid;
begin
  if not public.est_admin() then raise exception 'ACCES_REFUSE'; end if;
  perform public.expirer_reservations();
  select * into v_demande from public.demandes_changement
  where id = p_demande_id and statut = 'en_attente' for update;
  if not found then raise exception 'DEMANDE_INTROUVABLE'; end if;
  if not p_accepter then
    update public.demandes_changement set statut = 'refusee', traitee_at = now()
    where id = p_demande_id;
    return;
  end if;
  select groupe_id into v_groupe from public.reservations
  where id = v_demande.ancienne_reservation_id and statut = 'confirme' for update;
  if v_groupe is null then raise exception 'PAS_CONFIRME'; end if;
  begin
    update public.reservations set statut = 'annule'
    where id = v_demande.ancienne_reservation_id;
    insert into public.reservations (groupe_id, sujet_id, statut, confirmed_at)
    values (v_groupe, v_demande.nouveau_sujet_id, 'confirme', now());
  exception when unique_violation then
    raise exception 'SUJET_INDISPONIBLE';
  end;
  update public.demandes_changement
  set statut = 'acceptee', traitee_at = now()
  where id = p_demande_id;
end
$$;
