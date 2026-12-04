-- Listas rápidas en los demás módulos, con la misma técnica de `20270118000100_accounts_read_policy_speed`.
-- Las políticas de lectura de contactos, oportunidades, cotizaciones, pedidos y prospectos llamaban a
-- `can_read_team_record` o `can_read_record` por cada fila (permisos, jerarquía de roles, rama compartida y equipos,
-- repetidos fila por fila): con 1.641 contactos, 0,9 s solo para contarlos. La de productos llamaba a `has_perm`
-- por cada producto. Nada de eso depende de la fila salvo el propietario, el id y la cuenta u oportunidad del
-- registro: ahora se calcula una sola vez por consulta (subconsultas sin correlación) y cada fila solo se compara
-- contra el resultado. Las reglas son las mismas; la prueba compara ambas registro por registro.

-- Cuentas en cuyo equipo está, con acceso de lectura o edición a los registros del objeto que cuelgan de la cuenta:
-- contactos (`contact_access`) y oportunidades, cotizaciones y pedidos (`opportunity_access`).
create function public.team_readable_account_ids(p_object text)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select case when not public.has_perm(p_object, 'read') then '{}'::uuid[] else array(
    select m.account_id from public.account_team_members m
    where m.user_id = auth.uid()
      and case p_object
            when 'accounts' then m.account_access
            when 'contacts' then m.contact_access
            when 'cases' then m.case_access
            when 'opportunities' then m.opportunity_access
            when 'quotes' then m.opportunity_access
            when 'orders' then m.opportunity_access
          end in ('read', 'edit')
  ) end;
$$;
revoke execute on function public.team_readable_account_ids(text) from public, anon;
grant execute on function public.team_readable_account_ids(text) to authenticated;

-- Oportunidades que lee por equipo, como `team_access('opportunities', id)`: las de su equipo de oportunidad y las de
-- las cuentas en cuyo equipo tiene acceso a oportunidades. El permiso que se exige es el del objeto que se consulta
-- (oportunidades, o las cotizaciones y pedidos que heredan de la oportunidad).
create function public.readable_team_opportunity_ids(p_object text)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select case when not public.has_perm(p_object, 'read') then '{}'::uuid[] else array(
    select m.opportunity_id from public.opportunity_team_members m
    where m.user_id = auth.uid() and m.access in ('read', 'edit')
    union
    select o.id from public.opportunities o
    join public.account_team_members m on m.account_id = o.account_id
    where m.user_id = auth.uid() and m.opportunity_access in ('read', 'edit')
  ) end;
$$;
revoke execute on function public.readable_team_opportunity_ids(text) from public, anon;
grant execute on function public.readable_team_opportunity_ids(text) to authenticated;

drop policy "contactos: ver" on public.contacts;
create policy "contactos: ver" on public.contacts
  for select to authenticated using (
    (select public.reads_all_records('contacts'))
    or owner_id = any ((select public.readable_owner_ids('contacts'))::uuid[])
    or account_id = any ((select public.team_readable_account_ids('contacts'))::uuid[])
  );

drop policy "oportunidades: ver" on public.opportunities;
create policy "oportunidades: ver" on public.opportunities
  for select to authenticated using (
    (select public.reads_all_records('opportunities'))
    or owner_id = any ((select public.readable_owner_ids('opportunities'))::uuid[])
    or id = any ((select public.readable_team_opportunity_ids('opportunities'))::uuid[])
  );

-- Cotizaciones y pedidos heredan la lectura de su oportunidad; sin oportunidad, la de su cuenta.
drop policy "cotizaciones: ver" on public.quotes;
create policy "cotizaciones: ver" on public.quotes
  for select to authenticated using (
    (select public.reads_all_records('quotes'))
    or owner_id = any ((select public.readable_owner_ids('quotes'))::uuid[])
    or opportunity_id = any ((select public.readable_team_opportunity_ids('quotes'))::uuid[])
    or (opportunity_id is null and account_id = any ((select public.team_readable_account_ids('quotes'))::uuid[]))
  );

drop policy "pedidos: ver" on public.orders;
create policy "pedidos: ver" on public.orders
  for select to authenticated using (
    (select public.reads_all_records('orders'))
    or owner_id = any ((select public.readable_owner_ids('orders'))::uuid[])
    or opportunity_id = any ((select public.readable_team_opportunity_ids('orders'))::uuid[])
    or (opportunity_id is null and account_id = any ((select public.team_readable_account_ids('orders'))::uuid[]))
  );

drop policy "prospectos: ver" on public.leads;
create policy "prospectos: ver" on public.leads
  for select to authenticated using (
    (select public.reads_all_records('leads'))
    or owner_id = any ((select public.readable_owner_ids('leads'))::uuid[])
  );

drop policy "productos: ver" on public.products;
create policy "productos: ver" on public.products
  for select to authenticated using ((select public.has_perm('products', 'read')));
