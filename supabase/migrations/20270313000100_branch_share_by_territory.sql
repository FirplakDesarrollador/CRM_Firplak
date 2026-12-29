-- Promotores que ven solo los clientes de su territorio (decisión de Luis, 29 dic 2026).
--
-- Un ejecutivo y sus promotores comparten clientes y negocios por rama de roles (`share_within` / `share_business`):
-- hasta hoy el promotor veía TODO lo de su ejecutivo. Los promotores técnicos atienden solo una parte: el de Santa
-- Marta, los clientes de Magdalena; no los de Córdoba o Sucre de la misma ejecutiva, que lo confundirían.
--
-- Regla nueva, por rol: un rol marcado con `share_by_territory` recibe de su rama solo los clientes de los
-- departamentos de los territorios de cada persona (Configuración → Territorios). Sin departamentos asignados no
-- recibe nada de la rama. Lo propio y lo de sus subordinados no cambia; los roles sin la marca siguen como estaban.
--
-- Dónde está un cliente, para esta regla (pedido expreso de Luis: una empresa con oficina en Bogotá y tiendas en la
-- costa es territorio de la costa):
--   1. el departamento de su dirección de entrega y los de sus tiendas y puntos de entrega activos;
--   2. solo si no tiene nada de eso, el departamento de facturación.
-- Contactos, oportunidades, cotizaciones y pedidos del ejecutivo se ven si su cliente se ve; los prospectos, por su
-- departamento; las actividades siguen a su registro, como siempre. Un departamento sin promotor no lo ve ninguno.
-- Las ventas de SAP del ejecutivo (Indicadores) no se muestran a quien tiene la rama limitada: son por vendedor y
-- no se pueden partir por departamento con esta regla.

alter table public.roles add column share_by_territory boolean not null default false;
comment on column public.roles.share_by_territory is
  'Quienes tienen este rol reciben de su rama compartida solo los clientes de los departamentos de sus territorios.';

-- El punto de entrega lleva su departamento: la ciudad sola no dice de qué territorio es.
alter table public.account_delivery_points add column department text;
comment on column public.account_delivery_points.department is
  'Departamento del punto (Colombia). Vacío se llena solo si la ciudad es un municipio único; define qué promotor ve la cuenta.';

create function public.delivery_point_place()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int;
  v_dep text;
begin
  new.department := nullif(btrim(new.department), '');
  if new.department is not null then
    select distinct m.department into v_dep from public.co_municipalities m
    where public.normalize_text(m.department) = public.normalize_text(new.department);
    if v_dep is null then
      raise exception '«%» no es un departamento de Colombia.', new.department using errcode = '23514';
    end if;
    new.department := v_dep;
  else
    -- Sin departamento: se deduce de la ciudad cuando no hay duda (Bogotá se escribe de muchas formas).
    if public.normalize_text(new.city) in ('bogota', 'bogota dc', 'bogota d.c.', 'bogota d.c', 'bogota, d.c.') then
      new.department := 'Bogotá D.C.';
    else
      select count(*), min(m.department) into v_n, v_dep from public.co_municipalities m
      where public.normalize_text(m.city) = public.normalize_text(new.city);
      if v_n = 1 then
        new.department := v_dep;
      end if;
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.delivery_point_place() from public, anon, authenticated;
create trigger account_delivery_points_place before insert or update of city, department on public.account_delivery_points
  for each row execute function public.delivery_point_place();
-- Los que ya existen: se deduce igual.
update public.account_delivery_points set city = city where true;

-- Departamentos (normalizados) a los que se limita lo que quien consulta recibe de su rama. Nulo = sin límite.
create function public.my_share_departments()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select case when coalesce((select r.share_by_territory from public.profiles p join public.roles r on r.id = p.role_id
                             where p.id = auth.uid() and p.is_active), false)
    then array(select distinct public.normalize_text(d) from public.territories t, unnest(t.departments) d
               where t.user_id = auth.uid() and nullif(btrim(d), '') is not null)
  end;
$$;
revoke execute on function public.my_share_departments() from public, anon, authenticated;

-- Los demás propietarios de la rama que comparte ese tipo de registro con quien consulta (sin mirar el límite).
create function public.branch_owner_ids(p_object text)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  with recursive mine as (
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
  select array(select o.id from public.profiles o where o.id <> auth.uid() and o.role_id in (select b.id from branch b));
$$;
revoke execute on function public.branch_owner_ids(text) from public, anon, authenticated;

-- Con la rama limitada: los propietarios de la rama (para exigir que el registro sea de uno de ellos). Si no, vacío.
create function public.branch_limited_owner_ids(p_object text)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select case when public.my_share_departments() is null or not public.has_perm(p_object, 'read') then '{}'::uuid[]
              else public.branch_owner_ids(p_object) end;
$$;
revoke execute on function public.branch_limited_owner_ids(text) from public, anon;
grant execute on function public.branch_limited_owner_ids(text) to authenticated;

-- Con la rama limitada: las cuentas de la rama que están en sus departamentos (entrega y tiendas primero; sin eso,
-- facturación). Sin límite devuelve vacío: esos propietarios ya entran completos por `readable_owner_ids`.
create function public.branch_limited_account_ids(p_object text)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select case when public.my_share_departments() is null or not public.has_perm(p_object, 'read') then '{}'::uuid[] else array(
    select a.id from public.accounts a
    where a.owner_id = any (public.branch_owner_ids(p_object))
      and exists (
        select 1 from (
          select a.shipping_state as d where nullif(btrim(a.shipping_state), '') is not null
          union all
          select dp.department from public.account_delivery_points dp
          where dp.account_id = a.id and dp.is_active and dp.department is not null
          union all
          select a.billing_state
          where nullif(btrim(a.shipping_state), '') is null
            and not exists (select 1 from public.account_delivery_points dp
                            where dp.account_id = a.id and dp.is_active and dp.department is not null)
        ) x
        where public.normalize_text(x.d) = any (public.my_share_departments()))
  ) end;
$$;
revoke execute on function public.branch_limited_account_ids(text) from public, anon;
grant execute on function public.branch_limited_account_ids(text) to authenticated;

-- Con la rama limitada: los prospectos de la rama que están en sus departamentos.
create function public.branch_limited_lead_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select case when public.my_share_departments() is null or not public.has_perm('leads', 'read') then '{}'::uuid[] else array(
    select l.id from public.leads l
    where l.owner_id = any (public.branch_owner_ids('leads'))
      and public.normalize_text(l.state) = any (public.my_share_departments())
  ) end;
$$;
revoke execute on function public.branch_limited_lead_ids() from public, anon;
grant execute on function public.branch_limited_lead_ids() to authenticated;

-- La rama completa solo entra para quien no la tiene limitada.
create or replace function public.shares_branch_with(p_owner uuid, p_object text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_owner is not null and p_owner <> auth.uid() and public.my_share_departments() is null
     and p_owner = any (public.branch_owner_ids(p_object));
$$;

create or replace function public.readable_owner_ids(p_object text)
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
  )
  select case when not public.has_perm(p_object, 'read') then '{}'::uuid[] else array(
    select auth.uid() where auth.uid() is not null
    union
    select o.id from public.profiles o where o.role_id in (select s.id from subordinate_roles s)
    union
    select b from unnest(public.branch_owner_ids(p_object)) b where public.my_share_departments() is null
  ) end;
$$;

-- Lo que la rama limitada deja leer, registro por registro (para las funciones que preguntan por uno solo).
create function public.branch_limited_reads(p_object text, p_owner uuid, p_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_account uuid;
begin
  if p_id is null or public.my_share_departments() is null then
    return false;
  end if;
  case p_object
    when 'accounts' then return p_id = any (public.branch_limited_account_ids('accounts'));
    when 'leads' then return p_id = any (public.branch_limited_lead_ids());
    when 'contacts' then select c.account_id into v_account from public.contacts c where c.id = p_id;
    when 'opportunities' then select o.account_id into v_account from public.opportunities o where o.id = p_id;
    when 'quotes' then select q.account_id into v_account from public.quotes q where q.id = p_id;
    when 'orders' then select o.account_id into v_account from public.orders o where o.id = p_id;
    else return false;
  end case;
  return v_account is not null
     and v_account = any (public.branch_limited_account_ids(p_object))
     and p_owner = any (public.branch_limited_owner_ids(p_object));
end;
$$;
revoke execute on function public.branch_limited_reads(text, uuid, uuid) from public, anon, authenticated;

create or replace function public.can_read_team_record(p_object text, p_owner uuid, p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.can_read_record(p_object, p_owner)
      or (public.has_perm(p_object, 'read') and public.team_access(p_object, p_id) is not null)
      or public.branch_limited_reads(p_object, p_owner, p_id);
$$;

-- Políticas de lectura: las mismas, más lo que entra por la rama limitada (calculado una vez por consulta).
drop policy "cuentas: ver" on public.accounts;
create policy "cuentas: ver" on public.accounts
  for select to authenticated using (
    (select public.reads_all_records('accounts'))
    or owner_id = any ((select public.readable_owner_ids('accounts'))::uuid[])
    or id = any ((select public.readable_team_account_ids())::uuid[])
    or id = any ((select public.branch_limited_account_ids('accounts'))::uuid[])
  );

drop policy "contactos: ver" on public.contacts;
create policy "contactos: ver" on public.contacts
  for select to authenticated using (
    (select public.reads_all_records('contacts'))
    or owner_id = any ((select public.readable_owner_ids('contacts'))::uuid[])
    or account_id = any ((select public.team_readable_account_ids('contacts'))::uuid[])
    or id = any ((select public.shared_contact_ids())::uuid[])
    or (account_id = any ((select public.branch_limited_account_ids('contacts'))::uuid[])
        and owner_id = any ((select public.branch_limited_owner_ids('contacts'))::uuid[]))
  );

drop policy "oportunidades: ver" on public.opportunities;
create policy "oportunidades: ver" on public.opportunities
  for select to authenticated using (
    (select public.reads_all_records('opportunities'))
    or owner_id = any ((select public.readable_owner_ids('opportunities'))::uuid[])
    or id = any ((select public.readable_team_opportunity_ids('opportunities'))::uuid[])
    or (account_id = any ((select public.branch_limited_account_ids('opportunities'))::uuid[])
        and owner_id = any ((select public.branch_limited_owner_ids('opportunities'))::uuid[]))
  );

drop policy "cotizaciones: ver" on public.quotes;
create policy "cotizaciones: ver" on public.quotes
  for select to authenticated using (
    (select public.reads_all_records('quotes'))
    or owner_id = any ((select public.readable_owner_ids('quotes'))::uuid[])
    or opportunity_id = any ((select public.readable_team_opportunity_ids('quotes'))::uuid[])
    or (opportunity_id is null and account_id = any ((select public.team_readable_account_ids('quotes'))::uuid[]))
    or (account_id = any ((select public.branch_limited_account_ids('quotes'))::uuid[])
        and owner_id = any ((select public.branch_limited_owner_ids('quotes'))::uuid[]))
  );

drop policy "pedidos: ver" on public.orders;
create policy "pedidos: ver" on public.orders
  for select to authenticated using (
    (select public.reads_all_records('orders'))
    or owner_id = any ((select public.readable_owner_ids('orders'))::uuid[])
    or opportunity_id = any ((select public.readable_team_opportunity_ids('orders'))::uuid[])
    or (opportunity_id is null and account_id = any ((select public.team_readable_account_ids('orders'))::uuid[]))
    or (account_id = any ((select public.branch_limited_account_ids('orders'))::uuid[])
        and owner_id = any ((select public.branch_limited_owner_ids('orders'))::uuid[]))
  );

drop policy "prospectos: ver" on public.leads;
create policy "prospectos: ver" on public.leads
  for select to authenticated using (
    (select public.reads_all_records('leads'))
    or owner_id = any ((select public.readable_owner_ids('leads'))::uuid[])
    or id = any ((select public.branch_limited_lead_ids())::uuid[])
  );
