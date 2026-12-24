-- Sucursal del mismo cliente en la otra unidad de negocio (Firplak / CEFI), con contactos compartidos.
--
-- CEFI factura a otra sucursal del mismo cliente. Cuando esa sucursal todavía no existe, el asesor mezclaba los
-- negocios de carpintería de obra en la cuenta de Firplak, la única que tenía. Decisiones de Luis (23 dic 2026):
--   · El dueño de una cuenta puede crear su sucursal en la otra unidad («Crear sucursal CEFI» / «… Firplak»). Nace
--     como Prospecto, sin Código SAP, con el mismo dueño y los datos generales de la ficha (NIT, direcciones,
--     canal, mercado…). No lleva actividades, oportunidades, cotizaciones ni pedidos.
--   · Las dos cuentas quedan enlazadas (accounts.unit_sibling_id, en ambos sentidos).
--   · Los contactos no se copian: se comparten. El contacto sigue siendo uno, de su cuenta original, y queda
--     además enlazado a la sucursal (contact_accounts).
--   · Una oportunidad hecha por error en la otra unidad se pasa a la sucursal con sus cotizaciones. Hacia CEFI,
--     solo si es de tipo Carpintería de Obra. Con pedidos ya no se mueve: el pedido salió a nombre de esa sucursal.

alter table public.accounts add column unit_sibling_id uuid unique references public.accounts (id) on delete set null;
alter table public.accounts add constraint accounts_unit_sibling_other check (unit_sibling_id is distinct from id);
comment on column public.accounts.unit_sibling_id is 'La sucursal del mismo cliente en la otra unidad de negocio (Firplak / CEFI). Enlace en ambos sentidos; lo mantiene create_unit_sibling.';

create table public.contact_accounts (
  contact_id uuid not null references public.contacts (id) on delete cascade,
  account_id uuid not null references public.accounts (id) on delete cascade,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (contact_id, account_id)
);
create index contact_accounts_account_idx on public.contact_accounts (account_id);
comment on table public.contact_accounts is 'Contactos compartidos con otra cuenta del mismo cliente (su sucursal en la otra unidad de negocio). El contacto sigue perteneciendo a contacts.account_id.';
alter table public.contact_accounts enable row level security;
revoke all on public.contact_accounts from public, anon;
grant select on public.contact_accounts to authenticated;
-- Se ve el enlace de las cuentas que la persona puede ver (la política de cuentas decide). Solo escriben las funciones.
create policy "contactos compartidos: ver" on public.contact_accounts
  for select to authenticated using (exists (select 1 from public.accounts a where a.id = contact_accounts.account_id));

-- Contactos que llegan por una cuenta con la que se comparten. Corre con los permisos de quien consulta.
create function public.shared_contact_ids()
returns uuid[]
language sql
stable
set search_path = ''
as $$
  select coalesce(array_agg(distinct ca.contact_id), '{}'::uuid[]) from public.contact_accounts ca;
$$;
revoke execute on function public.shared_contact_ids() from public, anon;
grant execute on function public.shared_contact_ids() to authenticated;

drop policy "contactos: ver" on public.contacts;
create policy "contactos: ver" on public.contacts
  for select to authenticated using (
    (select public.reads_all_records('contacts'))
    or owner_id = any ((select public.readable_owner_ids('contacts'))::uuid[])
    or account_id = any ((select public.team_readable_account_ids('contacts'))::uuid[])
    or id = any ((select public.shared_contact_ids())::uuid[])
  );

create function public.create_unit_sibling(p_account uuid, p_contacts uuid[] default '{}')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a public.accounts%rowtype;
  v_unit text;
  v_nit text;
  v_found uuid[];
  v_new uuid;
begin
  if auth.uid() is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  select * into v_a from public.accounts where id = p_account for update;
  if not found then
    raise exception 'La cuenta no existe.' using errcode = '42501';
  end if;
  if v_a.owner_id is distinct from auth.uid() and not public.has_perm('system', 'manage_customers') then
    raise exception 'Solo el propietario de la cuenta puede crear su sucursal en la otra unidad de negocio.' using errcode = '42501';
  end if;
  if v_a.unit_sibling_id is not null then
    raise exception 'La cuenta «%» ya tiene su sucursal en la otra unidad de negocio.', v_a.name using errcode = '23514';
  end if;
  v_unit := case when v_a.business_unit = 'CEFI' then 'Firplak' else 'CEFI' end;

  -- Si el cliente ya tiene una cuenta en la otra unidad (mismo NIT), se enlaza esa en vez de crear otra.
  v_nit := nullif(regexp_replace(coalesce(v_a.tax_id, ''), '[^0-9]', '', 'g'), '');
  if v_nit is not null then
    select array_agg(b.id) into v_found from public.accounts b
    where b.business_unit = v_unit and b.unit_sibling_id is null and b.id <> v_a.id and b.is_demo = v_a.is_demo
      and regexp_replace(coalesce(b.tax_id, ''), '[^0-9]', '', 'g') = v_nit;
  end if;
  if cardinality(v_found) > 1 then
    raise exception 'Este cliente ya tiene varias cuentas en % con el mismo NIT: pide a quien administra los clientes que enlace la correcta.', v_unit
      using errcode = '23514';
  elsif cardinality(v_found) = 1 then
    v_new := v_found[1];
  else
    insert into public.accounts (
      name, account_type, business_unit, owner_id, created_by, is_demo, industry, market, segment, zone, tax_id,
      phone, email, einvoice_email, website, description, employees, annual_revenue, rating,
      billing_street, billing_city, billing_state, billing_country, billing_cutoff_day,
      shipping_street, shipping_city, shipping_state, shipping_country,
      incoterm, destination_port, port_of_loading, transport_type, custom_fields)
    values (
      v_a.name, 'Prospecto', v_unit, v_a.owner_id, auth.uid(), v_a.is_demo, v_a.industry, v_a.market, v_a.segment, v_a.zone, v_a.tax_id,
      v_a.phone, v_a.email, v_a.einvoice_email, v_a.website, v_a.description, v_a.employees, v_a.annual_revenue, v_a.rating,
      v_a.billing_street, v_a.billing_city, v_a.billing_state, v_a.billing_country, v_a.billing_cutoff_day,
      v_a.shipping_street, v_a.shipping_city, v_a.shipping_state, v_a.shipping_country,
      v_a.incoterm, v_a.destination_port, v_a.port_of_loading, v_a.transport_type, v_a.custom_fields)
    returning id into v_new;
  end if;

  update public.accounts set unit_sibling_id = v_new where id = v_a.id;
  update public.accounts set unit_sibling_id = v_a.id where id = v_new;

  -- Solo contactos de la cuenta de origen: se comparten, no se copian.
  insert into public.contact_accounts (contact_id, account_id, created_by)
  select c.id, v_new, auth.uid() from public.contacts c
  where c.account_id = v_a.id and c.id = any (coalesce(p_contacts, '{}'::uuid[]))
  on conflict do nothing;
  return v_new;
end;
$$;
revoke execute on function public.create_unit_sibling(uuid, uuid[]) from public, anon;
grant execute on function public.create_unit_sibling(uuid, uuid[]) to authenticated;

-- Pasa una oportunidad (con sus cotizaciones) a la sucursal del cliente en la otra unidad de negocio.
create function public.move_opportunity_to_sibling(p_opp uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_o public.opportunities%rowtype;
  v_a public.accounts%rowtype;
  v_b public.accounts%rowtype;
begin
  if auth.uid() is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  select * into v_o from public.opportunities where id = p_opp for update;
  if not found then
    raise exception 'La oportunidad no existe.' using errcode = '42501';
  end if;
  select * into v_a from public.accounts where id = v_o.account_id;
  if v_o.owner_id is distinct from auth.uid() and v_a.owner_id is distinct from auth.uid()
     and not public.has_perm('system', 'manage_customers') then
    raise exception 'Solo el propietario de la oportunidad o de la cuenta puede pasarla a la otra unidad de negocio.' using errcode = '42501';
  end if;
  select * into v_b from public.accounts where id = v_a.unit_sibling_id;
  if not found then
    raise exception 'La cuenta «%» no tiene sucursal en la otra unidad de negocio: créala primero desde la ficha de la cuenta.', v_a.name
      using errcode = '23514';
  end if;
  if v_b.business_unit = 'CEFI' and v_o.sale_type is distinct from 'Carpintería de Obra'
     and not exists (select 1 from public.quotes q where q.opportunity_id = v_o.id and q.sale_type = 'Carpintería de Obra') then
    raise exception 'Solo se pasan a CEFI los negocios de tipo Carpintería de Obra. Si este lo es, corrige primero el tipo.' using errcode = '23514';
  end if;
  if exists (select 1 from public.orders r where r.opportunity_id = v_o.id) then
    raise exception 'Esta oportunidad ya tiene pedidos a nombre de la sucursal actual: no se puede pasar a otra unidad de negocio.' using errcode = '23514';
  end if;
  if v_b.market is distinct from v_a.market or v_b.industry is distinct from v_a.industry then
    raise exception 'La sucursal «%» quedó en otro mercado o canal: los precios y la moneda de las cotizaciones no le sirven.', v_b.name
      using errcode = '23514';
  end if;

  -- Los contactos del negocio quedan compartidos con la sucursal, para que sigan apareciendo allá.
  insert into public.contact_accounts (contact_id, account_id, created_by)
  select distinct c.id, v_b.id, auth.uid() from public.contacts c
  where c.account_id = v_a.id
    and (c.id = v_o.contact_id or c.id in (select q.contact_id from public.quotes q where q.opportunity_id = v_o.id))
  on conflict do nothing;

  -- Es el mismo cliente: las reglas de cambio de cuenta (pensadas para otro cliente) no aplican.
  perform set_config('firplak.account_merge', '1', true);
  update public.opportunities set account_id = v_b.id where id = v_o.id;
  update public.quotes set account_id = v_b.id where opportunity_id = v_o.id and account_id is distinct from v_b.id;
  perform set_config('firplak.account_merge', '', true);
  return v_b.id;
end;
$$;
revoke execute on function public.move_opportunity_to_sibling(uuid) from public, anon;
grant execute on function public.move_opportunity_to_sibling(uuid) to authenticated;
