begin;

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
revoke execute on function public.reserver_sujet(text, text, uuid),
  public.confirmer_reservation(text, text), public.annuler_reservation(text, text)
  from public, anon, authenticated;

commit;
