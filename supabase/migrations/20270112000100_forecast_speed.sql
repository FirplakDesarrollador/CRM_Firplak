-- Carga más rápida de Pronóstico e Indicadores. No cambia ningún resultado.
--
-- 1. `sap_is_international` y `sap_customer_root` eran funciones SQL con `set search_path`: Postgres no puede
--    incrustarlas en la consulta y las ejecutaba fila por fila (771 ms por pasada sobre 92 mil líneas de venta,
--    contra 123 ms con la misma regla escrita en la consulta). Sin esa cláusula se incrustan. Son inmutables, no
--    leen tablas y solo usan funciones de pg_catalog, que siempre se busca primero: no hay nada que secuestrar.
--    (El asesor de seguridad las listará como «search_path mutable»: es intencional.)
create or replace function public.sap_is_international(p_zone text, p_card_code text)
returns boolean
language sql
immutable
as $$ select upper(trim(coalesce(p_zone, ''))) = 'EXTERIOR' or upper(coalesce(p_card_code, '')) like 'CE%' $$;

create or replace function public.sap_customer_root(p_card_code text)
returns text
language sql
immutable
as $$
  select case when p_card_code ~ '-[0-9]+$' then regexp_replace(p_card_code, '-[0-9]+$', '') else p_card_code end;
$$;

-- 2. Las filas del pronóstico real dicen si lo abierto es pedido o entrega: con eso la página arma todo de una vez.
drop function public.forecast_real_rows(text, date, uuid);
create function public.forecast_real_rows(p_period_type text, p_period_start date, p_user uuid default null)
returns table (layer text, amount numeric, zone text, channel text, seller text, territory text, intl boolean,
               subgroup text, segment text, card_code text, customer_name text, day date, kind text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_end date := public.goal_period_end(p_period_type, p_period_start);
  v_today date := (now() at time zone 'America/Bogota')::date;
  v_sales_until date := coalesce((select max(s.sale_date) from public.sap_sales s), '-infinity'::date);
begin
  return query
  with mine as (select z.seller from public.sap_sellers z where z.user_id = p_user),
  x as (
    -- Facturado según el archivo de ventas.
    select 'i'::text as layer, s.amount, coalesce(s.zone, c.zone) as zone, coalesce(s.channel, c.channel) as channel, s.seller,
           coalesce(nullif(trim(s.territory), ''), c.territory) as territory, public.sap_is_international(coalesce(s.zone, c.zone), s.card_code) as intl,
           coalesce(s.subgroup, c.subgroup) as subgroup, s.segment, s.card_code, s.customer_name, s.sale_date as d, null::text as kind
    from public.sap_sales s
    left join public.sap_customers c on c.card_code = s.card_code
    where s.sale_date between p_period_start and v_end
      and (p_user is null or s.seller in (select m.seller from mine m))
    union all
    -- Facturado después del archivo de ventas: facturas y notas crédito de SAP.
    select 'i', case when f.kind = 'credit' then -f.amount else f.amount end, coalesce(c.zone, h.zone), coalesce(c.channel, h.channel), f.seller,
           coalesce(c.territory, h.territory), public.sap_is_international(coalesce(c.zone, h.zone), f.card_code), c.subgroup, f.segment, f.card_code, f.customer_name, f.base_date, null
    from public.sap_backlog f
    left join public.sap_customers c on c.card_code = f.card_code
    left join lateral (select s.zone, s.channel, nullif(trim(s.territory), '') as territory from public.sap_sales s
                       where s.card_code = f.card_code order by s.sale_date desc limit 1) h on true
    where f.kind in ('invoice', 'credit')
      and f.batch = (select st.batch from public.sap_backlog_state st where st.id)
      and f.base_date > v_sales_until and f.base_date between p_period_start and v_end
      and (p_user is null or f.seller in (select m.seller from mine m))
    union all
    -- Pedidos y entregas abiertos: clasificados por el maestro de clientes y, si falta, por su última venta.
    select 'b', b.amount, coalesce(c.zone, h.zone), coalesce(c.channel, h.channel), b.seller,
           coalesce(c.territory, h.territory), public.sap_is_international(coalesce(c.zone, h.zone), b.card_code), c.subgroup, b.segment, b.card_code, b.customer_name, b.forecast_date, b.kind
    from public.sap_backlog_lines() b
    -- Una línea con tienda de destino (cadenas facturadas a una sola razón social) se clasifica por la tienda:
    -- así lo hace el archivo de ventas.
    left join public.sap_customers c on c.card_code = coalesce(b.store_code, b.card_code)
    left join lateral (select s.zone, s.channel, nullif(trim(s.territory), '') as territory from public.sap_sales s
                       where s.card_code = coalesce(b.store_code, b.card_code) order by s.sale_date desc limit 1) h on true
    where b.forecast_date between p_period_start and v_end and b.amount > 0
      and b.overdue_days <= public.sap_stale_days()
      and (p_user is null or public.sap_backlog_is_of(p_user, b.seller, b.card_code))
    union all
    -- Oportunidades abiertas del CRM: canal de la cuenta y vendedor de SAP de quien lleva el crédito.
    select 'o', op.amount * sc.share * coalesce(cr.percent, 100) / 100, c.zone, coalesce(c.channel, a.industry),
           coalesce((select z.seller from public.sap_sellers z where z.user_id = coalesce(cr.user_id, op.owner_id) order by z.seller limit 1),
                    (select nullif(p.full_name, '') from public.profiles p where p.id = coalesce(cr.user_id, op.owner_id))),
           c.territory, public.sap_is_international(c.zone, a.sap_card_code), c.subgroup, null, a.sap_card_code, a.name, greatest(sc.forecast_date, v_today), null
    from public.opportunities op
    join public.opportunity_schedule() sc on sc.opportunity_id = op.id
    left join public.opportunity_credit cr on cr.opportunity_id = op.id and cr.user_id = p_user
    left join public.accounts a on a.id = op.account_id
    left join public.sap_customers c on c.card_code = a.sap_card_code
    where not op.is_closed and greatest(sc.forecast_date, v_today) between p_period_start and v_end
      and (p_user is null or cr.user_id is not null)
  )
  select x.layer, x.amount, x.zone, x.channel, x.seller, x.territory, x.intl, x.subgroup, x.segment, x.card_code, x.customer_name, x.d, x.kind from x;
end;
$$;
revoke execute on function public.forecast_real_rows(text, date, uuid) from public, anon, authenticated;

-- 3. Todo lo que la página de Pronóstico necesita del pronóstico real, en una sola consulta: la serie por día, la
--    composición por corte y el detalle de la proyección. Antes eran tres funciones y cada una recalculaba la
--    proyección completa. El mercado y el canal solo filtran la composición.
create function public.forecast_real_bundle(p_period_type text, p_period_start date, p_user uuid default null,
                                            p_market text default null, p_channel text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_end date := public.goal_period_end(p_period_type, p_period_start);
  v_today date := (now() at time zone 'America/Bogota')::date;
  v_out jsonb;
begin
  if p_user is null and not public.sap_sales_sees_all() then
    return null;
  end if;
  if p_user is not null and not public.can_see_goal(p_user) then
    return null;
  end if;
  with st as materialized (select sr.* from public.forecast_stat_rows(p_period_type, p_period_start, p_user) sr),
  rr as materialized (select x.* from public.forecast_real_rows(p_period_type, p_period_start, p_user) x),
  -- La proyección de cada mes, repartida por igual en los días hábiles que le quedan.
  sp as (
    select dd::date as d, r.total / w.n as a
    from (select st.month_start as m, sum(st.amount) as total from st group by st.month_start) r
    cross join lateral (select greatest(r.m, v_today) as d0, (r.m + interval '1 month' - interval '1 day')::date as d1) lim
    cross join lateral (select public.business_days(lim.d0, lim.d1) as n) w
    cross join lateral generate_series(lim.d0::timestamp, lim.d1::timestamp, interval '1 day') dd
    where r.total > 0 and w.n > 0 and extract(isodow from dd) < 6 and dd::date between p_period_start and v_end
  ),
  dy as (
    select x.d, sum(x.i) as i, sum(x.o) as o, sum(x.e) as e, sum(x.p) as p, sum(x.s) as s
    from (
      select rr.day as d, case when rr.layer = 'i' then rr.amount else 0 end as i,
             case when rr.layer = 'b' and rr.kind = 'order' then rr.amount else 0 end as o,
             case when rr.layer = 'b' and rr.kind = 'delivery' then rr.amount else 0 end as e,
             case when rr.layer = 'o' then rr.amount else 0 end as p, 0::numeric as s
      from rr
      union all
      select sp.d, 0, 0, 0, 0, sp.a from sp
    ) x
    group by x.d
  ),
  al as (
    select rr.layer, rr.amount, rr.zone, rr.channel, rr.seller, rr.territory, rr.intl, rr.subgroup, rr.segment from rr
    union all
    select 'p', st.amount, st.zone, st.channel, st.seller, st.territory,
           st.unit_key = 'bolsa:exterior' or public.sap_is_international(st.zone, st.unit_key), st.subgroup, null
    from st where st.amount > 0
  ),
  bd as (
    select d.dim, d.k,
           coalesce(sum(x.amount) filter (where x.layer = 'i'), 0) as i, coalesce(sum(x.amount) filter (where x.layer = 'b'), 0) as b,
           coalesce(sum(x.amount) filter (where x.layer = 'o'), 0) as o, coalesce(sum(x.amount) filter (where x.layer = 'p'), 0) as p,
           sum(x.amount) as tot
    from al x
    cross join lateral (values
      ('zone', coalesce(nullif(trim(x.zone), ''), 'Sin zona')),
      ('channel', coalesce(nullif(trim(x.channel), ''), 'Sin canal')),
      ('channel_market', coalesce(nullif(trim(x.channel), ''), 'Sin canal') || '|' || case when x.intl then 'Internacional' else 'Nacional' end),
      ('seller', coalesce(nullif(trim(x.seller), ''), 'Sin vendedor')),
      ('group', case when x.layer <> 'o' and x.channel = 'Canal Constructores' and not x.intl
                     then 'Constructores · ' || coalesce(nullif(trim(x.segment), ''), 'Sin segmento')
                     else coalesce(nullif(trim(x.subgroup), ''), 'Sin subgrupo') end),
      ('country', case when x.intl then coalesce(nullif(trim(x.territory), ''), 'Sin país') end)
    ) d(dim, k)
    where d.k is not null
      and (p_market is null or x.intl = (p_market = 'internacional'))
      and (p_channel is null or coalesce(nullif(trim(x.channel), ''), 'Sin canal') = p_channel)
    group by d.dim, d.k
  ),
  un as (
    select st.unit_key as k, min(st.unit_name) as nm, bool_or(st.pooled) as pl, min(st.channel) as ch, count(distinct st.month_start)::int as mo,
           sum(st.base) as b, sum(st.placed) as p, sum(st.amount) as a
    from st group by st.unit_key
  )
  select jsonb_build_object(
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', dy.d, 'invoiced', dy.i, 'orders', dy.o, 'deliveries', dy.e,
                                                         'opportunities', dy.p, 'projected', dy.s) order by dy.d) from dy), '[]'::jsonb),
    'breakdown', coalesce((select jsonb_agg(jsonb_build_object('dimension', bd.dim, 'key', bd.k, 'invoiced', bd.i, 'backlog', bd.b,
                                                              'opportunities', bd.o, 'projected', bd.p) order by bd.dim, bd.tot desc) from bd), '[]'::jsonb),
    'units', coalesce((select jsonb_agg(jsonb_build_object('key', un.k, 'name', un.nm, 'pooled', un.pl, 'channel', un.ch, 'months', un.mo,
                                                          'base', un.b, 'placed', un.p, 'projected', un.a) order by un.a desc, un.b desc) from un), '[]'::jsonb))
  into v_out;
  return v_out;
end;
$$;
revoke execute on function public.forecast_real_bundle(text, date, uuid, text, text) from public, anon;
grant execute on function public.forecast_real_bundle(text, date, uuid, text, text) to authenticated;
