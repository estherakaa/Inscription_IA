-- Le numéro d'un groupe dissous redevient disponible : on prend le plus petit numéro libre.
alter table public.groupes alter column numero drop identity if exists;

create or replace function public.attribuer_numero_groupe()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.numero is null then
    perform pg_advisory_xact_lock(hashtext('groupes_numero'));
    select min(n.n) into new.numero
    from generate_series(1, (select coalesce(max(numero), 0) + 1 from public.groupes)) as n(n)
    where not exists (select 1 from public.groupes g where g.numero = n.n);
  end if;
  return new;
end;
$$;

drop trigger if exists groupes_numero_libre on public.groupes;
create trigger groupes_numero_libre
  before insert on public.groupes
  for each row execute function public.attribuer_numero_groupe();

alter table public.groupes alter column numero set not null;
