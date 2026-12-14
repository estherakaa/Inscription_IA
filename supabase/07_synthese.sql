begin;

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

commit;
