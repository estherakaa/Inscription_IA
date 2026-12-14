do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      perform cron.schedule(
        'expirer-reservations',
        '15 seconds',
        'select public.expirer_reservations()'
      );
    exception when others then
      raise notice 'Le calendrier de 15 secondes n’est pas accepté ; programmation chaque minute.';
      perform cron.schedule(
        'expirer-reservations',
        '* * * * *',
        'select public.expirer_reservations()'
      );
    end;
  else
    raise exception 'pg_cron doit être activé avant d’exécuter supabase/04_cron.sql.';
  end if;
end
$$;

do $$
declare
  v_table text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_table in array array['sujets', 'groupes', 'etudiants', 'reservations', 'demandes_changement']
    loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = v_table
      ) then
        execute format('alter publication supabase_realtime add table public.%I', v_table);
      end if;
    end loop;
  else
    raise exception 'La publication supabase_realtime est absente.';
  end if;
end
$$;
