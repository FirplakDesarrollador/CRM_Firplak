-- Tiendas del cliente en las visitas (Luis, 21 dic 2026).
--
-- Hay clientes del Canal Distribución que existen una sola vez (como en SAP) y tienen varias tiendas. En vez de crear
-- una cuenta por tienda, los «puntos de entrega» de la cuenta pasan a ser también sus tiendas, salas o puntos de venta:
--   · cada punto dice de qué tipo es (Tienda, Sala de exhibición, CEDI u Oficina), para que un CEDI no cuente como
--     tienda sin visitar;
--   · la visita guarda a cuál punto fue (`activities.delivery_point_id`). La app la exige cuando la cuenta es del Canal
--     Distribución y tiene puntos creados, con la salida «Otro lugar»; la base solo garantiza que el punto sea de la
--     cuenta visitada;
--   · `account_point_visits` resume, por punto, cuántas visitas tiene y cuándo fue la última;
--   · la copia para trabajar sin señal trae los puntos de las cuentas del Canal Distribución.

alter table public.account_delivery_points
  add column point_type text not null default 'Tienda'
    constraint account_delivery_points_type_check check (point_type in ('Tienda', 'Sala de exhibición', 'CEDI', 'Oficina'));
comment on column public.account_delivery_points.point_type is
  'Qué es el punto: Tienda, Sala de exhibición, CEDI u Oficina. Las visitas se siguen por tienda o sala.';

-- Los que ya existen se clasifican por su nombre; el resto queda como Tienda.
update public.account_delivery_points set point_type = 'CEDI'
 where name ~* '\mcedi\M|centro de distribuci|bodega';
update public.account_delivery_points set point_type = 'Sala de exhibición'
 where point_type = 'Tienda' and name ~* '\msala\M|showroom|exhibici';
update public.account_delivery_points set point_type = 'Oficina'
 where point_type = 'Tienda' and name ~* '\moficina';

alter table public.activities
  add column delivery_point_id uuid references public.account_delivery_points (id) on delete set null;
create index activities_delivery_point_idx on public.activities (delivery_point_id) where delivery_point_id is not null;
comment on column public.activities.delivery_point_id is
  'Visita: tienda, sala o punto de venta de la cuenta que se visitó. Vacío = otro lugar o cuenta sin puntos.';

create or replace function public.activity_defaults()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_point_account uuid;
begin
  if new.account_id is null and new.opportunity_id is not null then
    select account_id into new.account_id from public.opportunities where id = new.opportunity_id;
  end if;
  if new.account_id is null and new.case_id is not null then
    select account_id, coalesce(new.contact_id, contact_id) into new.account_id, new.contact_id
      from public.cases where id = new.case_id;
  end if;
  if new.account_id is null and new.contact_id is not null then
    select account_id into new.account_id from public.contacts where id = new.contact_id;
  end if;
  -- Punto de venta visitado: solo en la visita y siempre de la cuenta de la actividad. Si otra operación de la base
  -- deja la visita en otra cuenta (p. ej. al unir cuentas), el punto se suelta en vez de frenar esa operación.
  if new.delivery_point_id is not null then
    if new.activity_type <> 'visit' then
      new.delivery_point_id := null;
    else
      select d.account_id into v_point_account from public.account_delivery_points d where d.id = new.delivery_point_id;
      if new.account_id is null then
        new.account_id := v_point_account;
      elsif v_point_account is distinct from new.account_id then
        if pg_trigger_depth() = 1 then
          raise exception 'El punto de venta elegido no es de la cuenta visitada.' using errcode = 'check_violation';
        end if;
        new.delivery_point_id := null;
      end if;
    end if;
  end if;
  if new.activity_type in ('note', 'email') and tg_op = 'INSERT' and new.status = 'pending' then
    new.status := 'completed';
  end if;
  -- La visita ya ocurrió: completada siempre, al crearla y al editarla, llegue lo que llegue.
  if new.activity_type = 'visit' then
    if new.account_id is null and new.opportunity_id is null and new.lead_id is null and new.contact_id is null
       and pg_trigger_depth() = 1 then
      raise exception 'La visita debe quedar ligada a una cuenta, una oportunidad, un prospecto o un contacto.'
        using errcode = 'check_violation';
    end if;
    new.status := 'completed';
    -- Sin fecha es de hoy (hora de Colombia): así aparece en listas, calendario e indicadores.
    if new.due_date is null then
      new.due_date := (now() at time zone 'America/Bogota')::date;
    end if;
  end if;
  if new.status = 'completed' and new.completed_at is null then
    new.completed_at := now();
  elsif new.status <> 'completed' then
    new.completed_at := null;
  end if;
  return new;
end;
$$;

-- Visitas por punto de una cuenta: cuántas y cuándo fue la última. Con los permisos de quien la llama: cada persona
-- cuenta las visitas que puede ver.
create function public.account_point_visits(p_account uuid)
returns table (point_id uuid, visits bigint, last_visit date)
language sql
stable
security invoker
set search_path = ''
as $$
  select a.delivery_point_id, count(*), max(a.due_date)
    from public.activities a
   where a.account_id = p_account and a.activity_type = 'visit' and a.delivery_point_id is not null
   group by a.delivery_point_id;
$$;
comment on function public.account_point_visits(uuid) is
  'Visitas registradas en cada tienda o punto de la cuenta: cantidad y fecha de la última.';
revoke execute on function public.account_point_visits(uuid) from public, anon;
grant execute on function public.account_point_visits(uuid) to authenticated;

-- Copia para trabajar sin señal: ahora con las tiendas y puntos de las cuentas del Canal Distribución.
create or replace function public.offline_snapshot()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with me as (
    select p.id, p.full_name from public.profiles p where p.id = auth.uid()
  ),
  hoy as (
    select d, (d::timestamp at time zone 'America/Bogota') as desde, ((d + 8)::timestamp at time zone 'America/Bogota') as hasta
    from (select (now() at time zone 'America/Bogota')::date as d) x
  ),
  opps as (
    select o.id, o.name, o.account_id, o.contact_id, o.amount, o.currency, o.close_date, o.next_step, o.probability,
           s.name as stage, s.color as stage_color
    from public.opportunities o
    join me on me.id = o.owner_id
    left join public.pipeline_stages s on s.id = o.stage_id
    where not o.is_closed
  ),
  agenda as (
    select a.id, a.activity_type, a.subject, a.description, a.status, a.priority, a.due_date, a.start_at, a.end_at,
           a.location, a.account_id, a.contact_id, a.opportunity_id, a.lead_id,
           c.name as account_name, k.full_name as contact_name, o.name as opportunity_name, l.full_name as lead_name
    from public.activities a
    join me on me.id = a.owner_id
    cross join hoy
    left join public.accounts c on c.id = a.account_id
    left join public.contacts k on k.id = a.contact_id
    left join public.opportunities o on o.id = a.opportunity_id
    left join public.leads l on l.id = a.lead_id
    where a.activity_type in ('task', 'call', 'meeting')
      and (
        (a.status in ('pending', 'in_progress')
          and ((a.due_date is null and a.start_at is null) or a.due_date <= hoy.d + 7 or a.start_at < hoy.hasta))
        or (a.activity_type = 'meeting' and a.status <> 'cancelled' and a.start_at >= hoy.desde and a.start_at < hoy.hasta)
      )
  ),
  accts as (
    select a.id, a.name, a.account_number, a.account_type, a.industry, a.market, a.segment, a.tax_id, a.phone, a.email,
           a.website, a.rating, a.payment_terms, a.price_book_id, a.sap_card_code, a.owner_id,
           a.billing_street, a.billing_city, a.billing_state, a.billing_country,
           a.shipping_street, a.shipping_city, a.shipping_state, a.shipping_country
    from public.accounts a
    where a.owner_id = (select id from me)
       or a.id in (select t.account_id from public.account_team_members t where t.user_id = (select id from me))
       or a.id in (select account_id from opps)
       or a.id in (select account_id from agenda)
  ),
  people as (
    select k.id, k.account_id, k.full_name, k.title, k.email, k.phone, k.mobile
    from public.contacts k
    where k.account_id in (select id from accts)
  ),
  -- Tiendas y puntos de entrega de las cuentas del Canal Distribución: la visita registrada sin señal dice a cuál fue.
  points as (
    select d.id, d.account_id, d.name, d.city, d.point_type
    from public.account_delivery_points d
    where d.is_active
      and d.account_id in (select x.id from accts x where x.industry = 'Canal Distribución')
  ),
  items as (
    select p.id, p.name, p.product_code, p.family, p.unit, p.description
    from public.products p
    where p.is_active
  ),
  books as (
    select b.id, b.name, b.market, b.channel, b.currency, b.is_client_list
    from public.price_books b
    where b.is_active and (not b.is_client_list or b.id in (select price_book_id from accts))
  ),
  prices as (
    select e.price_book_id, e.product_id, e.unit_price
    from public.price_book_entries e
    where e.is_active and e.price_book_id in (select id from books) and e.product_id in (select id from items)
  )
  select jsonb_build_object(
    'version', 1,
    'generated_at', now(),
    'today', (select d from hoy),
    'user', (select jsonb_build_object('id', me.id, 'name', me.full_name) from me),
    'accounts', coalesce((select jsonb_agg(to_jsonb(x) order by x.name) from accts x), '[]'::jsonb),
    'contacts', coalesce((select jsonb_agg(to_jsonb(x) order by x.full_name) from people x), '[]'::jsonb),
    'delivery_points', coalesce((select jsonb_agg(to_jsonb(x) order by x.name) from points x), '[]'::jsonb),
    'opportunities', coalesce((select jsonb_agg(to_jsonb(x) order by x.close_date nulls last, x.name) from opps x), '[]'::jsonb),
    'activities', coalesce((select jsonb_agg(to_jsonb(x) order by coalesce(x.start_at, x.due_date::timestamp at time zone 'America/Bogota') nulls last, x.subject) from agenda x), '[]'::jsonb),
    'products', coalesce((select jsonb_agg(to_jsonb(x) order by x.name) from items x), '[]'::jsonb),
    'price_books', coalesce((select jsonb_agg(to_jsonb(x) order by x.name) from books x), '[]'::jsonb),
    -- Los precios van compactos (lista, producto, precio): con el catálogo completo son decenas de miles.
    'prices', coalesce((select jsonb_agg(jsonb_build_array(x.price_book_id, x.product_id, x.unit_price)) from prices x), '[]'::jsonb)
  );
$$;

revoke execute on function public.offline_snapshot() from public, anon;
grant execute on function public.offline_snapshot() to authenticated;
