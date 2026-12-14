begin;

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
  if p_sujet_id is not null and v_count <> 3 then raise exception 'GROUPE_INCOMPLET'; end if;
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

commit;
