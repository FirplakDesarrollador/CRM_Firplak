-- Datos de exportación en cotizaciones y pedidos del mercado Internacional (pedido de Luis, 2026-11-30).
--
--   · La cuenta guarda lo acordado con el cliente: Incoterm, tipo de transporte, puerto de embarque y puerto destino
--     (este último ya existía). Se proponen en cada cotización y pedido, y el comercial los puede cambiar: un cliente
--     con negociación FOB puede cerrar un negocio puntual en DDP.
--   · La cotización lleva Incoterm y tipo de transporte (con las condiciones de pago, que ya tenía).
--   · El pedido lleva además puerto de embarque, puerto destino, flete y seguro: logística internacional los necesita
--     para gestionar el despacho. Sin ellos no se puede activar.

alter table public.accounts add column incoterm text, add column transport_type text, add column port_of_loading text;
comment on column public.accounts.incoterm is 'Incoterm acordado con el cliente del exterior: se propone en sus cotizaciones y pedidos.';
comment on column public.accounts.transport_type is 'Tipo de transporte habitual del cliente del exterior: Marítimo o Terrestre.';
comment on column public.accounts.port_of_loading is 'Puerto de embarque habitual (Cartagena o Buenaventura), para clientes del exterior.';

alter table public.quotes add column transport_type text;
comment on column public.quotes.transport_type is 'Tipo de transporte de la exportación: Marítimo o Terrestre. Se propone el de la cuenta.';

alter table public.orders add column transport_type text, add column port_of_loading text, add column destination_port text,
  add column freight_terms text, add column insurance_terms text;
comment on column public.orders.transport_type is 'Tipo de transporte de la exportación: viene de la cotización o de la cuenta.';
comment on column public.orders.port_of_loading is 'Puerto de embarque (Cartagena o Buenaventura). Se propone el de la cuenta.';
comment on column public.orders.destination_port is 'Puerto destino que indica el cliente. Se propone el de la cuenta.';
comment on column public.orders.freight_terms is 'Flete de la exportación, en texto (normalmente «Al cobro»).';
comment on column public.orders.insurance_terms is 'Seguro de la exportación, en texto (normalmente «Por el comprador»).';

-- Cotización del mercado Internacional: lo que no se escribió se toma de la cuenta.
create function public.quote_export_terms()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  a record;
begin
  if new.account_id is null then
    return new;
  end if;
  select c.market, c.incoterm, c.transport_type into a from public.accounts c where c.id = new.account_id;
  if a.market is distinct from 'Internacional' then
    return new;
  end if;
  new.incoterm := coalesce(nullif(trim(new.incoterm), ''), a.incoterm);
  new.transport_type := coalesce(nullif(trim(new.transport_type), ''), a.transport_type);
  return new;
end;
$$;
revoke execute on function public.quote_export_terms() from public, anon, authenticated;
create trigger quotes_export_terms before insert or update on public.quotes
  for each row execute function public.quote_export_terms();

-- Pedido del mercado Internacional: lo que no se escribió viene de su cotización (Incoterm y transporte) y de la
-- cuenta (también los puertos). El flete y el seguro empiezan con lo habitual.
create function public.order_export_terms()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  a record;
  q record;
begin
  if new.account_id is null then
    return new;
  end if;
  select c.market, c.incoterm, c.transport_type, c.port_of_loading, c.destination_port into a from public.accounts c where c.id = new.account_id;
  if a.market is distinct from 'Internacional' then
    return new;
  end if;
  if new.quote_id is not null then
    select t.incoterm, t.transport_type into q from public.quotes t where t.id = new.quote_id;
    new.incoterm := coalesce(nullif(trim(new.incoterm), ''), q.incoterm);
    new.transport_type := coalesce(nullif(trim(new.transport_type), ''), q.transport_type);
  end if;
  new.incoterm := coalesce(nullif(trim(new.incoterm), ''), a.incoterm);
  new.transport_type := coalesce(nullif(trim(new.transport_type), ''), a.transport_type);
  new.port_of_loading := coalesce(nullif(trim(new.port_of_loading), ''), a.port_of_loading);
  new.destination_port := coalesce(nullif(trim(new.destination_port), ''), a.destination_port);
  new.freight_terms := coalesce(nullif(trim(new.freight_terms), ''), 'Al cobro');
  new.insurance_terms := coalesce(nullif(trim(new.insurance_terms), ''), 'Por el comprador');
  -- Un pedido de exportación no se activa sin lo que logística internacional necesita para gestionarlo. Los puertos
  -- solo aplican al transporte marítimo.
  if new.status = 'Activado' and (tg_op = 'INSERT' or old.status is distinct from 'Activado') then
    declare
      v_missing text := concat_ws(', ',
        case when new.incoterm is null then 'Incoterm' end,
        case when new.transport_type is null then 'Tipo de transporte' end,
        case when new.transport_type = 'Marítimo' and new.port_of_loading is null then 'Puerto de embarque' end,
        case when new.transport_type = 'Marítimo' and new.destination_port is null then 'Puerto destino' end);
    begin
      if v_missing <> '' then
        raise exception 'Faltan datos de exportación para activar el pedido: %.', v_missing using errcode = '23514';
      end if;
    end;
  end if;
  return new;
end;
$$;
revoke execute on function public.order_export_terms() from public, anon, authenticated;
create trigger orders_export_terms before insert or update on public.orders
  for each row execute function public.order_export_terms();
