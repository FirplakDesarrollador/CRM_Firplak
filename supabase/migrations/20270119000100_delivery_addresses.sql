-- Direcciones de entrega según cómo vende cada canal (pedido de Luis, 2026-12-02).
--
-- · Canal Constructores: cada oportunidad es una obra y se entrega en la obra, no en la oficina del constructor. La
--   oportunidad guarda la dirección y la ciudad de la obra; sus cotizaciones y pedidos las llevan y, si se escriben
--   en uno de ellos, quedan en la oportunidad.
-- · Canal Distribución: una cuenta puede tener varias tiendas, salas o un CEDI. Cada cuenta tiene sus «puntos de
--   entrega» y la cotización o el pedido elige a cuál va.
-- · Cliente final: solo cuando se marca que el despacho va al cliente final del distribuidor se piden su nombre,
--   dirección y ciudad.
-- · Pedido directo: un pedido sin cotización dice cómo se recibió (orden de compra, correo, chat, visita o llamada).
-- · La cotización sigue el nombre y la dirección de facturación de la cuenta hasta que se presenta al cliente; antes
--   quedaba fija al salir de Borrador, aunque nadie la hubiera visto todavía.

-- ---------------------------------------------------------------------------
-- Columnas nuevas
-- ---------------------------------------------------------------------------
alter table public.opportunities
  add column delivery_address text,
  add column delivery_city text;
comment on column public.opportunities.delivery_address is 'Canal Constructores: dirección de la obra, donde se entrega.';
comment on column public.opportunities.delivery_city is 'Canal Constructores: ciudad de la obra.';

create table public.account_delivery_points (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  address text not null check (length(trim(address)) > 0),
  city text not null check (length(trim(city)) > 0),
  contact_id uuid references public.contacts (id) on delete set null,
  sap_code text,
  is_default boolean not null default false,
  is_active boolean not null default true,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index account_delivery_points_account_idx on public.account_delivery_points (account_id);
create unique index account_delivery_points_default_idx on public.account_delivery_points (account_id) where is_default;
alter table public.account_delivery_points enable row level security;
comment on table public.account_delivery_points is
  'Puntos de entrega de una cuenta (tienda, sala o CEDI): la cotización o el pedido elige a cuál va el despacho. sap_code es el código del punto de venta en SAP, si lo tiene.';

-- Los ve quien ve la cuenta y los cambia quien puede editarla.
create policy "puntos de entrega: ver" on public.account_delivery_points for select to authenticated
  using (exists (select 1 from public.accounts a where a.id = account_id));
create policy "puntos de entrega: cambiar" on public.account_delivery_points for all to authenticated
  using (exists (select 1 from public.accounts a where a.id = account_id and public.can_edit_team_record('accounts', a.owner_id, a.id)))
  with check (exists (select 1 from public.accounts a where a.id = account_id and public.can_edit_team_record('accounts', a.owner_id, a.id)));

create trigger account_delivery_points_updated_at before update on public.account_delivery_points
  for each row execute function public.set_updated_at();

-- Un solo punto predeterminado por cuenta: el primero lo es; marcar otro desmarca el anterior; uno inactivo no lo es.
create or replace function public.delivery_point_default()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.name := trim(new.name);
  new.address := trim(new.address);
  new.city := trim(new.city);
  new.sap_code := nullif(trim(new.sap_code), '');
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, auth.uid());
    if not exists (select 1 from public.account_delivery_points p where p.account_id = new.account_id and p.is_default) then
      new.is_default := new.is_active;
    end if;
  end if;
  if not new.is_active then
    new.is_default := false;
  end if;
  if new.contact_id is not null
     and not exists (select 1 from public.contacts c where c.id = new.contact_id and c.account_id = new.account_id) then
    raise exception 'El contacto del punto de entrega debe ser de la misma cuenta.' using errcode = '23514';
  end if;
  if new.is_default then
    update public.account_delivery_points p set is_default = false
      where p.account_id = new.account_id and p.is_default and p.id <> new.id;
  end if;
  return new;
end;
$$;
revoke execute on function public.delivery_point_default() from public, anon, authenticated;
create trigger account_delivery_points_default before insert or update on public.account_delivery_points
  for each row execute function public.delivery_point_default();

alter table public.quotes
  add column delivery_point_id uuid references public.account_delivery_points (id) on delete set null,
  add column end_customer_delivery boolean not null default false,
  add column end_customer_address text,
  add column end_customer_city text;
alter table public.orders
  add column delivery_point_id uuid references public.account_delivery_points (id) on delete set null,
  add column end_customer_delivery boolean not null default false,
  add column end_customer_address text,
  add column end_customer_city text,
  add column order_source text check (order_source in ('Orden de compra', 'Correo', 'Chat o WhatsApp', 'Visita', 'Llamada', 'Cotización aceptada'));
create index quotes_delivery_point_idx on public.quotes (delivery_point_id) where delivery_point_id is not null;
create index orders_delivery_point_idx on public.orders (delivery_point_id) where delivery_point_id is not null;
comment on column public.orders.order_source is 'Cómo se recibió el pedido. «Cotización aceptada» lo pone el sistema al crearlo desde una cotización.';

-- Lo que ya tenía cliente final lo conserva; los pedidos que salieron de una cotización lo dicen.
update public.quotes set end_customer_delivery = true where nullif(trim(end_customer_name), '') is not null;
update public.orders set end_customer_delivery = true where nullif(trim(end_customer_name), '') is not null;
update public.orders set order_source = 'Cotización aceptada' where quote_id is not null;

-- ---------------------------------------------------------------------------
-- Cotización
-- ---------------------------------------------------------------------------
-- Corre después de quotes_defaults (cuenta y direcciones de la cuenta ya resueltas) y antes de quotes_details.
create or replace function public.quote_delivery()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_acc public.accounts%rowtype;
  v_point public.account_delivery_points%rowtype;
  v_address text;
  v_city text;
begin
  select * into v_acc from public.accounts where id = new.account_id;

  -- Hasta presentarla al cliente, la cotización sigue el nombre y la dirección de facturación de la cuenta.
  if tg_op = 'UPDATE' and new.status in ('En revisión', 'Aprobada') and new.account_id is not distinct from old.account_id then
    new.bill_to_name := v_acc.name;
    new.billing_address := public.format_address(v_acc.billing_street, v_acc.billing_city, v_acc.billing_state, v_acc.billing_country);
  end if;

  -- Cliente final: sus datos solo valen con la casilla marcada. Lo que llega con nombre y sin casilla (una cotización
  -- hecha sin señal, por ejemplo) la marca.
  if not new.end_customer_delivery and nullif(trim(new.end_customer_name), '') is not null
     and (tg_op = 'INSERT' or new.end_customer_name is distinct from old.end_customer_name) then
    new.end_customer_delivery := true;
  end if;
  if not new.end_customer_delivery then
    new.end_customer_name := null;
    new.end_customer_tax_id := null;
    new.end_customer_address := null;
    new.end_customer_city := null;
  end if;

  -- Punto de entrega de la cuenta (tienda, sala o CEDI): trae su dirección y su ciudad.
  if new.delivery_point_id is not null then
    select * into v_point from public.account_delivery_points where id = new.delivery_point_id;
    if v_point.account_id is distinct from new.account_id then
      if tg_op = 'UPDATE' and new.account_id is distinct from old.account_id and new.delivery_point_id is not distinct from old.delivery_point_id then
        new.delivery_point_id := null;
      else
        raise exception 'El punto de entrega no es de esta cuenta.' using errcode = '23514';
      end if;
    elsif tg_op = 'INSERT' or new.delivery_point_id is distinct from old.delivery_point_id then
      new.shipping_address := concat_ws(' · ', v_point.name, v_point.address);
      new.delivery_city := v_point.city;
      new.shipping_manual := true;
    end if;
  end if;
  if tg_op = 'UPDATE' and old.delivery_point_id is not null and new.delivery_point_id is null then
    new.shipping_manual := false;
    new.shipping_address := coalesce(
      public.format_address(v_acc.shipping_street, v_acc.shipping_city, v_acc.shipping_state, v_acc.shipping_country),
      public.format_address(v_acc.billing_street, v_acc.billing_city, v_acc.billing_state, v_acc.billing_country));
  end if;

  -- Canal Constructores: la dirección de la obra es la de la oportunidad. Si ya la tiene, la cotización la toma.
  -- (is_own_delivery_address se define más abajo: plpgsql la resuelve al ejecutar.)
  if v_acc.industry = 'Canal Constructores' and new.opportunity_id is not null
     and (tg_op = 'INSERT' or new.opportunity_id is distinct from old.opportunity_id) then
    select nullif(trim(o.delivery_address), ''), nullif(trim(o.delivery_city), '') into v_address, v_city
      from public.opportunities o where o.id = new.opportunity_id;
    -- Al crearla manda lo que se escribió en la cotización (y queda en la oportunidad); sin eso, lo de la oportunidad.
    if v_city is not null and (tg_op = 'UPDATE' or not public.is_own_delivery_city(new.account_id, new.delivery_city)) then
      new.delivery_city := v_city;
    end if;
    if v_address is not null
       and (tg_op = 'UPDATE' or not coalesce(new.shipping_manual, false)
            or not public.is_own_delivery_address(new.account_id, new.shipping_address)) then
      new.shipping_address := v_address;
      new.shipping_manual := true;
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.quote_delivery() from public, anon, authenticated;
create trigger quotes_delivery before insert or update on public.quotes
  for each row execute function public.quote_delivery();

-- ¿Es una dirección propia del documento, y no la de la cuenta puesta por defecto?
create or replace function public.is_own_delivery_address(p_account uuid, p_address text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select nullif(trim(p_address), '') is not null and not exists (
    select 1 from public.accounts a
    where a.id = p_account
      and trim(p_address) in (
        coalesce(public.format_address(a.shipping_street, a.shipping_city, a.shipping_state, a.shipping_country), ''),
        coalesce(public.format_address(a.billing_street, a.billing_city, a.billing_state, a.billing_country), '')));
$$;
revoke execute on function public.is_own_delivery_address(uuid, text) from public, anon, authenticated;

-- Lo mismo para la ciudad: la de la cuenta, puesta por defecto, no cuenta como ciudad de la obra escrita a mano.
create or replace function public.is_own_delivery_city(p_account uuid, p_city text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select nullif(trim(p_city), '') is not null and not exists (
    select 1 from public.accounts a
    where a.id = p_account and lower(trim(p_city)) in (lower(coalesce(trim(a.shipping_city), '')), lower(coalesce(trim(a.billing_city), ''))));
$$;
revoke execute on function public.is_own_delivery_city(uuid, text) from public, anon, authenticated;

-- Canal Constructores: lo que se escribe en la cotización o en el pedido queda en la oportunidad (la obra).
create or replace function public.site_to_opportunity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_address text;
  v_city text := nullif(trim(new.delivery_city), '');
begin
  if new.opportunity_id is null
     or not exists (select 1 from public.accounts a where a.id = new.account_id and a.industry = 'Canal Constructores') then
    return null;
  end if;
  if tg_table_name = 'orders' and new.status <> 'Borrador' then
    return null;
  end if;
  if public.is_own_delivery_address(new.account_id, new.shipping_address) then
    v_address := trim(new.shipping_address);
  end if;
  update public.opportunities o
    set delivery_city = coalesce(v_city, o.delivery_city), delivery_address = coalesce(v_address, o.delivery_address)
    where o.id = new.opportunity_id
      and ((v_city is not null and o.delivery_city is distinct from v_city)
           or (v_address is not null and o.delivery_address is distinct from v_address));
  return null;
end;
$$;
revoke execute on function public.site_to_opportunity() from public, anon, authenticated;
create trigger quotes_site_to_opportunity after insert or update of delivery_city, shipping_address, opportunity_id on public.quotes
  for each row execute function public.site_to_opportunity();
create trigger orders_site_to_opportunity after insert or update of delivery_city, shipping_address, opportunity_id on public.orders
  for each row execute function public.site_to_opportunity();

-- Y al revés: al cambiar la dirección de la obra en la oportunidad, la llevan sus cotizaciones abiertas y sus pedidos
-- en borrador.
create or replace function public.opportunity_site_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_address text := nullif(trim(new.delivery_address), '');
  v_city text := nullif(trim(new.delivery_city), '');
begin
  if (v_address is null and v_city is null)
     or not exists (select 1 from public.accounts a where a.id = new.account_id and a.industry = 'Canal Constructores') then
    return null;
  end if;
  update public.quotes q
    set delivery_city = coalesce(v_city, q.delivery_city),
        shipping_address = coalesce(v_address, q.shipping_address),
        shipping_manual = q.shipping_manual or v_address is not null
    where q.opportunity_id = new.id and q.status not in ('Aceptada', 'Rechazada', 'Reemplazada')
      and ((v_city is not null and q.delivery_city is distinct from v_city)
           or (v_address is not null and q.shipping_address is distinct from v_address));
  update public.orders d
    set delivery_city = coalesce(v_city, d.delivery_city), shipping_address = coalesce(v_address, d.shipping_address)
    where d.opportunity_id = new.id and d.status = 'Borrador'
      and ((v_city is not null and d.delivery_city is distinct from v_city)
           or (v_address is not null and d.shipping_address is distinct from v_address));
  return null;
end;
$$;
revoke execute on function public.opportunity_site_changed() from public, anon, authenticated;
create trigger opportunities_site_changed after insert or update of delivery_address, delivery_city on public.opportunities
  for each row execute function public.opportunity_site_changed();

-- ---------------------------------------------------------------------------
-- Pedido
-- ---------------------------------------------------------------------------
-- Corre después de orders_defaults y antes de orders_details.
create or replace function public.order_delivery()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_acc public.accounts%rowtype;
  v_point public.account_delivery_points%rowtype;
  v_quote public.quotes%rowtype;
  v_address text;
  v_city text;
begin
  select * into v_acc from public.accounts where id = new.account_id;

  -- El pedido que sale de una cotización trae su punto de entrega y su cliente final.
  if tg_op = 'INSERT' and new.quote_id is not null then
    select * into v_quote from public.quotes where id = new.quote_id;
    new.order_source := coalesce(new.order_source, 'Cotización aceptada');
    if new.delivery_point_id is null and v_quote.delivery_point_id is not null
       and exists (select 1 from public.account_delivery_points p where p.id = v_quote.delivery_point_id and p.account_id = new.account_id) then
      new.delivery_point_id := v_quote.delivery_point_id;
    end if;
    if v_quote.end_customer_delivery then
      new.end_customer_delivery := true;
      new.end_customer_name := coalesce(new.end_customer_name, v_quote.end_customer_name);
      new.end_customer_tax_id := coalesce(new.end_customer_tax_id, v_quote.end_customer_tax_id);
      new.end_customer_address := coalesce(new.end_customer_address, v_quote.end_customer_address);
      new.end_customer_city := coalesce(new.end_customer_city, v_quote.end_customer_city);
    end if;
  end if;

  if not new.end_customer_delivery and nullif(trim(new.end_customer_name), '') is not null
     and (tg_op = 'INSERT' or new.end_customer_name is distinct from old.end_customer_name) then
    new.end_customer_delivery := true;
  end if;
  if not new.end_customer_delivery then
    new.end_customer_name := null;
    new.end_customer_tax_id := null;
    new.end_customer_address := null;
    new.end_customer_city := null;
  end if;

  if new.delivery_point_id is not null then
    select * into v_point from public.account_delivery_points where id = new.delivery_point_id;
    if v_point.account_id is distinct from new.account_id then
      if tg_op = 'UPDATE' and new.account_id is distinct from old.account_id and new.delivery_point_id is not distinct from old.delivery_point_id then
        new.delivery_point_id := null;
      else
        raise exception 'El punto de entrega no es de esta cuenta.' using errcode = '23514';
      end if;
    elsif tg_op = 'INSERT' or new.delivery_point_id is distinct from old.delivery_point_id then
      new.shipping_address := concat_ws(' · ', v_point.name, v_point.address);
      new.delivery_city := v_point.city;
      new.logistics_contact_id := coalesce(new.logistics_contact_id, v_point.contact_id);
    end if;
  end if;

  -- Canal Constructores: un pedido sin cotización toma la dirección de la obra de su oportunidad.
  if v_acc.industry = 'Canal Constructores' and new.opportunity_id is not null
     and ((tg_op = 'INSERT' and new.quote_id is null) or (tg_op = 'UPDATE' and new.opportunity_id is distinct from old.opportunity_id)) then
    select nullif(trim(o.delivery_address), ''), nullif(trim(o.delivery_city), '') into v_address, v_city
      from public.opportunities o where o.id = new.opportunity_id;
    -- Como en la cotización: al crearlo manda lo escrito en el pedido; sin eso, lo de la oportunidad.
    if v_city is not null and (tg_op = 'UPDATE' or not public.is_own_delivery_city(new.account_id, new.delivery_city)) then
      new.delivery_city := v_city;
    end if;
    if v_address is not null and (tg_op = 'UPDATE' or not public.is_own_delivery_address(new.account_id, new.shipping_address)) then
      new.shipping_address := v_address;
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.order_delivery() from public, anon, authenticated;
create trigger orders_delivery before insert or update on public.orders
  for each row execute function public.order_delivery();

-- ---------------------------------------------------------------------------
-- La cuenta cambia: sus cotizaciones sin presentar llevan el nombre y la dirección de facturación nuevos
-- ---------------------------------------------------------------------------
create or replace function public.account_billing_to_quotes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_billing text := public.format_address(new.billing_street, new.billing_city, new.billing_state, new.billing_country);
begin
  update public.quotes q set bill_to_name = new.name, billing_address = v_billing
    where q.account_id = new.id and q.status in ('Borrador', 'En revisión', 'Aprobada')
      and (q.bill_to_name is distinct from new.name or q.billing_address is distinct from v_billing);
  return null;
end;
$$;
revoke execute on function public.account_billing_to_quotes() from public, anon, authenticated;
create trigger accounts_billing_to_quotes after update of name, billing_street, billing_city, billing_state, billing_country on public.accounts
  for each row execute function public.account_billing_to_quotes();

-- Las que ya estaban en revisión o aprobadas con la dirección vieja.
update public.quotes q
  set bill_to_name = a.name,
      billing_address = public.format_address(a.billing_street, a.billing_city, a.billing_state, a.billing_country)
  from public.accounts a
  where a.id = q.account_id and q.status in ('En revisión', 'Aprobada')
    and (q.bill_to_name is distinct from a.name
         or q.billing_address is distinct from public.format_address(a.billing_street, a.billing_city, a.billing_state, a.billing_country));
