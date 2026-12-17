-- Lien de confirmation : recherche d'un membre, consultation du sujet et
-- confirmation sur place. Ajoute uniquement deux fonctions : aucune table,
-- aucune donnée ni aucune fonction existante n'est modifiée ou supprimée.
begin;

create or replace function public.resume_inscription(p_groupe uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, extensions
as $$
  select jsonb_build_object(
    'numero', g.numero,
    'membres', coalesce((
      select jsonb_agg(jsonb_build_object('nom', e.nom_complet, 'role', e.role) order by e.rang)
      from public.etudiants e where e.groupe_id = g.id
    ), '[]'::jsonb),
    'sujet', (
      select s.titre
      from public.reservations r join public.sujets s on s.id = r.sujet_id
      where r.groupe_id = g.id and r.statut = 'confirme'
      limit 1
    )
  )
  from public.groupes g where g.id = p_groupe
$$;

create or replace function public.rechercher_inscription(p_terme text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_terme text;
  v_mots text[];
begin
  v_terme := public.normaliser_nom(coalesce(p_terme, ''));
  if char_length(v_terme) < 2 then
    return '[]'::jsonb;
  end if;
  v_mots := string_to_array(v_terme, ' ');

  return coalesce((
    select jsonb_agg(public.resume_inscription(x.id) order by x.numero)
    from (
      select g.id, g.numero
      from public.groupes g
      where exists (
        select 1 from public.etudiants e
        where e.groupe_id = g.id
          and not exists (
            select 1 from unnest(v_mots) m where position(m in e.nom_normalise) = 0
          )
      )
      order by g.numero
      limit 8
    ) x
  ), '[]'::jsonb);
end
$$;

create or replace function public.confirmer_sujet_inscription(p_numero integer, p_sujet_id uuid, p_email text)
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

  select id into v_groupe from public.groupes where numero = p_numero for update;
  if v_groupe is null then
    raise exception 'ACCES_REFUSE';
  end if;

  -- Preuve d'appartenance : l'email d'un des membres du groupe.
  if not exists (
    select 1 from public.etudiants
    where groupe_id = v_groupe and email = lower(btrim(coalesce(p_email, '')))
  ) then
    raise exception 'EMAIL_INCORRECT';
  end if;

  if (select count(*) from public.etudiants where groupe_id = v_groupe) not between 1 and 3 then
    raise exception 'GROUPE_INCOMPLET';
  end if;

  select * into v_reservation
  from public.reservations
  where groupe_id = v_groupe and statut in ('temporaire', 'confirme')
  for update;

  if v_reservation.statut = 'confirme' then
    if v_reservation.sujet_id = p_sujet_id then
      return public.resume_inscription(v_groupe);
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
    values (v_groupe, p_sujet_id, 'confirme', now());
  exception
    when unique_violation then
      raise exception 'SUJET_INDISPONIBLE';
    when foreign_key_violation then
      raise exception 'SUJET_INTROUVABLE';
  end;

  return public.resume_inscription(v_groupe);
end
$$;

revoke all on function public.resume_inscription(uuid) from public, anon, authenticated;
revoke all on function public.rechercher_inscription(text) from public, anon, authenticated;
revoke all on function public.confirmer_sujet_inscription(integer, uuid, text) from public, anon, authenticated;
grant execute on function public.rechercher_inscription(text) to anon, authenticated;
grant execute on function public.confirmer_sujet_inscription(integer, uuid, text) to anon, authenticated;

commit;
