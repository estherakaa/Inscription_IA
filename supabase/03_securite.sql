alter table public.groupes enable row level security;
alter table public.etudiants enable row level security;
alter table public.sujets enable row level security;
alter table public.reservations enable row level security;
alter table public.demandes_changement enable row level security;
alter table public.admins enable row level security;

create or replace function public.est_admin()
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select exists (select 1 from public.admins where user_id = auth.uid())
$$;

create policy sujets_lecture_publique on public.sujets
  for select to anon, authenticated using (true);

create policy groupes_lecture_admin on public.groupes
  for select to authenticated using (public.est_admin());
create policy etudiants_lecture_admin on public.etudiants
  for select to authenticated using (public.est_admin());
create policy reservations_lecture_admin on public.reservations
  for select to authenticated using (public.est_admin());
create policy demandes_lecture_admin on public.demandes_changement
  for select to authenticated using (public.est_admin());

revoke all on table public.groupes, public.etudiants, public.sujets,
  public.reservations, public.demandes_changement, public.admins from anon, authenticated;
grant select on table public.sujets to anon, authenticated;
grant select on table public.groupes, public.etudiants, public.reservations,
  public.demandes_changement to anon, authenticated;

revoke all on all functions in schema public from public, anon, authenticated;
grant execute on function public.est_admin() to authenticated;
grant execute on function
  public.creer_groupe(jsonb, text),
  public.etat_groupe(text, text),
  public.demander_changement(text, text, uuid)
to anon, authenticated;

grant execute on function
  public.admin_creer_sujet(text, text),
  public.admin_modifier_sujet(uuid, text, text),
  public.admin_supprimer_sujet(uuid),
  public.admin_creer_groupe(jsonb, text, uuid),
  public.admin_attribuer(uuid, uuid),
  public.admin_liberer(uuid),
  public.admin_dissoudre_groupe(uuid),
  public.admin_ajouter_etudiant(uuid, text, text),
  public.admin_modifier_etudiant(uuid, text, text, text),
  public.admin_retirer_etudiant(uuid),
  public.admin_deplacer_etudiant(uuid, uuid),
  public.admin_definir_chef(uuid, text),
  public.admin_traiter_demande(uuid, boolean)
to authenticated;

grant execute on function public.expirer_reservations() to service_role;
