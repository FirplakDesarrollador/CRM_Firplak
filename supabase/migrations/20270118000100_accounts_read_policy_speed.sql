-- Lista de cuentas rápida. La política de lectura llamaba a `can_read_team_record` por cada fila: permisos,
-- jerarquía de roles (recursiva), rama compartida (recursiva) y equipo de la cuenta, todo repetido fila por fila.
-- Con 1.184 cuentas eran 0,65 s por consulta para un administrador y unos 2 s para un asesor, y la lista hace el
-- conteo y la página sobre todas las filas. Nada de eso depende de la fila salvo el propietario y el id: ahora se
-- calcula una sola vez por consulta (subconsultas sin correlación) y cada fila solo se compara contra el resultado.
-- La regla es la misma de `can_read_team_record('accounts', owner_id, id)`; la prueba compara ambas cuenta por cuenta.

-- ¿Lee todos los registros del objeto, sin importar de quién son?
create function public.reads_all_records(p_object text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.has_perm(p_object, 'read') and (
    public.sharing_access(p_object) in ('read', 'read_write')
    or public.has_perm(p_object, 'view_all')
    or public.has_perm(p_object, 'modify_all')
  );
$$;
revoke execute on function public.reads_all_records(text) from public, anon;
grant execute on function public.reads_all_records(text) to authenticated;

-- Propietarios cuyos registros puede leer: él mismo, quienes están por debajo en la jerarquía de roles
-- (`can_access_owner`) y los de su rama compartida (`shares_branch_with`).
create function public.readable_owner_ids(p_object text)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  with recursive subordinate_roles as (
    select r.id
    from public.roles r
    where r.parent_id = (select role_id from public.profiles where id = auth.uid())
    union
    select r.id
    from public.roles r
    join subordinate_roles s on r.parent_id = s.id
  ),
  mine as (
    select r.id, r.parent_id, r.share_within, r.share_business
    from public.roles r
    where r.id = (select p.role_id from public.profiles p where p.id = auth.uid() and p.is_active)
    union
    select r.id, r.parent_id, r.share_within, r.share_business
    from public.roles r
    join mine m on r.id = m.parent_id
  ),
  branch as (
    select m.id from mine m
    where m.share_within
      and (p_object in ('accounts', 'contacts', 'leads')
           or (m.share_business and p_object in ('opportunities', 'quotes', 'orders', 'activities')))
    union
    select r.id from public.roles r join branch b on r.parent_id = b.id
  )
  select case when not public.has_perm(p_object, 'read') then '{}'::uuid[] else array(
    select auth.uid() where auth.uid() is not null
    union
    select o.id from public.profiles o where o.role_id in (select s.id from subordinate_roles s)
    union
    select o.id from public.profiles o where o.id <> auth.uid() and o.role_id in (select b.id from branch b)
  ) end;
$$;
revoke execute on function public.readable_owner_ids(text) from public, anon;
grant execute on function public.readable_owner_ids(text) to authenticated;

-- Cuentas que lee por estar en su equipo (acceso de lectura o edición), como `team_access('accounts', id)`.
create function public.readable_team_account_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select case when not public.has_perm('accounts', 'read') then '{}'::uuid[] else array(
    select m.account_id from public.account_team_members m
    where m.user_id = auth.uid() and m.account_access in ('read', 'edit')
  ) end;
$$;
revoke execute on function public.readable_team_account_ids() from public, anon;
grant execute on function public.readable_team_account_ids() to authenticated;

drop policy "cuentas: ver" on public.accounts;
create policy "cuentas: ver" on public.accounts
  for select to authenticated using (
    (select public.reads_all_records('accounts'))
    or owner_id = any ((select public.readable_owner_ids('accounts'))::uuid[])
    or id = any ((select public.readable_team_account_ids())::uuid[])
  );
