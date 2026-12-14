insert into auth.users (id, encrypted_password)
values ('00000000-0000-4000-8000-000000000103', extensions.crypt('initial_test_12345', extensions.gen_salt('bf')));
insert into public.admins (user_id, nom, role, activation_par_lien)
values ('00000000-0000-4000-8000-000000000103', 'Test invitation', 'professeur', true);
insert into auth.sessions (id, user_id)
values ('00000000-0000-4000-8000-000000000203', '00000000-0000-4000-8000-000000000103');
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub','00000000-0000-4000-8000-000000000103','session_id','00000000-0000-4000-8000-000000000203')::text, true);
do $$
begin
  if public.est_admin() or public.mon_role_admin() <> 'activation_initiale' then
    raise exception 'Un compte sans mot de passe doit attendre son activation';
  end if;
  if public.activer_admin('nouveau_test_12345') then
    raise exception 'Un mot de passe absent ne peut pas activer le compte';
  end if;
end
$$;
reset role;
update auth.users set encrypted_password = extensions.crypt('nouveau_test_12345', extensions.gen_salt('bf'))
where id = '00000000-0000-4000-8000-000000000103';
set local role authenticated;
do $$
begin
  if public.activer_admin('autre_test_12345') or public.est_admin() then
    raise exception 'Un mot de passe incorrect ne peut pas activer le compte';
  end if;
  if not public.activer_admin('nouveau_test_12345') then
    raise exception 'Le premier mot de passe doit activer le compte';
  end if;
  if not public.est_admin() or public.mon_role_admin() <> 'professeur' then
    raise exception 'Les droits du professeur doivent être actifs';
  end if;
end
$$;
rollback;
