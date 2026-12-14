insert into auth.users (id, encrypted_password) values
  ('00000000-0000-4000-8000-000000000101', extensions.crypt('temporaire_test_123', extensions.gen_salt('bf'))),
  ('00000000-0000-4000-8000-000000000102', extensions.crypt('autre_test_12345', extensions.gen_salt('bf')));
insert into public.admins (user_id, nom, role)
values ('00000000-0000-4000-8000-000000000101', 'Test', 'developpeur');
insert into auth.sessions (id, user_id)
values ('00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000101');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub','00000000-0000-4000-8000-000000000101','session_id','00000000-0000-4000-8000-000000000201')::text, true);
do $$
begin
  if public.est_admin() or public.mon_role_admin() <> 'activation' then
    raise exception 'Un compte non activé ne doit pas être administrateur';
  end if;
  if public.activer_admin('temporaire_test_123') then
    raise exception 'Le mot de passe temporaire ne doit pas activer le compte';
  end if;
  begin
    perform public.admin_creer_sujet('Sujet interdit');
    raise exception 'Un compte non activé ne doit pas modifier les sujets';
  exception when raise_exception then
    if sqlerrm <> 'ACCES_REFUSE' then raise; end if;
  end;
end
$$;
reset role;
update auth.users set encrypted_password = extensions.crypt('nouveau_test_12345', extensions.gen_salt('bf'))
where id = '00000000-0000-4000-8000-000000000101';
set local role authenticated;
do $$
begin
  if public.activer_admin('mot_de_passe_faux') or public.est_admin() then
    raise exception 'Un mot de passe erroné ne doit pas activer le compte';
  end if;
  if not public.activer_admin('nouveau_test_12345') then
    raise exception 'Le changement valide doit activer le compte';
  end if;
  if not public.est_admin() or public.mon_role_admin() <> 'developpeur' then
    raise exception 'Le compte doit être activé après un changement valide';
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub','00000000-0000-4000-8000-000000000102','session_id','00000000-0000-4000-8000-000000000201')::text, true);
  begin
    perform public.activer_admin('nouveau_test_12345');
    raise exception 'Un autre compte ne doit pas pouvoir activer le compte';
  exception when raise_exception then
    if sqlerrm <> 'ACCES_REFUSE' then raise; end if;
  end;
end
$$;
reset role;
delete from auth.sessions where id = '00000000-0000-4000-8000-000000000201';
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub','00000000-0000-4000-8000-000000000101','session_id','00000000-0000-4000-8000-000000000201')::text, true);
do $$
begin
  if public.est_admin() or public.mon_role_admin() is not null then
    raise exception 'Une session révoquée ne doit pas conserver ses droits';
  end if;
end
$$;
rollback;
