-- Pronóstico: filtros de pantalla. Al tocar un canal, una zona, un vendedor, un subgrupo o un país (o elegir el
-- mercado), toda la página se filtra: el titular, las capas, la gráfica, los tableros y la proyección. No cambia
-- ningún cálculo: sin filtros, el resultado es el mismo de antes.
--
-- `p_filters` es un objeto con las claves opcionales market ('nacional' | 'internacional'), channel, zone, seller,
-- group y country; cada valor es la etiqueta tal como sale en la composición («Sin zona», «Constructores · VIS»…).

-- La regla de una fila frente a los filtros. `p_skip` es el corte que no se filtra: el tablero de un corte sigue
-- mostrando todas sus filas aunque una esté elegida. Sin `set search_path` para que Postgres la incruste en la
-- consulta (es inmutable y no lee tablas).
create function public.forecast_row_matches(p_filters jsonb, p_skip text, p_layer text, p_zone text, p_channel text,
                                            p_seller text, p_territory text, p_intl boolean, p_subgroup text, p_segment text)
returns boolean
language sql
immutable
as $$
  select p_filters is null or (
    (p_filters->>'market' is null or p_intl = (p_filters->>'market' = 'internacional'))
    and (coalesce(p_skip, '') = 'channel' or p_filters->>'channel' is null
         or coalesce(nullif(trim(p_channel), ''), 'Sin canal') = p_filters->>'channel')
    and (coalesce(p_skip, '') = 'zone' or p_filters->>'zone' is null
         or coalesce(nullif(trim(p_zone), ''), 'Sin zona') = p_filters->>'zone')
    and (coalesce(p_skip, '') = 'seller' or p_filters->>'seller' is null
         or coalesce(nullif(trim(p_seller), ''), 'Sin vendedor') = p_filters->>'seller')
    and (coalesce(p_skip, '') = 'group' or p_filters->>'group' is null
         or (case when p_layer <> 'o' and p_channel = 'Canal Constructores' and not p_intl
                  then 'Constructores · ' || coalesce(nullif(trim(p_segment), ''), 'Sin segmento')
                  else coalesce(nullif(trim(p_subgroup), ''), 'Sin subgrupo') end) = p_filters->>'group')
    and (coalesce(p_skip, '') = 'country' or p_filters->>'country' is null
         or (p_intl and coalesce(nullif(trim(p_territory), ''), 'Sin país') = p_filters->>'country'))
  );
$$;
revoke execute on function public.forecast_row_matches(jsonb, text, text, text, text, text, text, boolean, text, text) from public, anon, authenticated;

-- El paquete de la página, con los filtros de pantalla. `p_market` y `p_channel` siguen como antes (solo filtran la
-- composición): los usa la tarjeta de la meta en Indicadores.
drop function public.forecast_real_bundle(text, date, uuid, text, text);
create function public.forecast_real_bundle(p_period_type text, p_period_start date, p_user uuid default null,
                                            p_market text default null, p_channel text default null, p_filters jsonb default null)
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
  with st as materialized (
    select sr.*, (sr.unit_key = 'bolsa:exterior' or public.sap_is_international(sr.zone, sr.unit_key)) as intl
    from public.forecast_stat_rows(p_period_type, p_period_start, p_user) sr
  ),
  rr as materialized (select x.* from public.forecast_real_rows(p_period_type, p_period_start, p_user) x),
  -- Lo que pasa los filtros de pantalla: de aquí salen la serie por día y el detalle de la proyección.
  stf as (
    select st.* from st
    where public.forecast_row_matches(p_filters, null, 'p', st.zone, st.channel, st.seller, st.territory, st.intl, st.subgroup, null)
  ),
  rrf as (
    select rr.* from rr
    where public.forecast_row_matches(p_filters, null, rr.layer, rr.zone, rr.channel, rr.seller, rr.territory, rr.intl, rr.subgroup, rr.segment)
  ),
  -- La proyección de cada mes, repartida por igual en los días hábiles que le quedan.
  sp as (
    select dd::date as d, r.total / w.n as a
    from (select stf.month_start as m, sum(stf.amount) as total from stf group by stf.month_start) r
    cross join lateral (select greatest(r.m, v_today) as d0, (r.m + interval '1 month' - interval '1 day')::date as d1) lim
    cross join lateral (select public.business_days(lim.d0, lim.d1) as n) w
    cross join lateral generate_series(lim.d0::timestamp, lim.d1::timestamp, interval '1 day') dd
    where r.total > 0 and w.n > 0 and extract(isodow from dd) < 6 and dd::date between p_period_start and v_end
  ),
  dy as (
    select x.d, sum(x.i) as i, sum(x.o) as o, sum(x.e) as e, sum(x.p) as p, sum(x.s) as s
    from (
      select rrf.day as d, case when rrf.layer = 'i' then rrf.amount else 0 end as i,
             case when rrf.layer = 'b' and rrf.kind = 'order' then rrf.amount else 0 end as o,
             case when rrf.layer = 'b' and rrf.kind = 'delivery' then rrf.amount else 0 end as e,
             case when rrf.layer = 'o' then rrf.amount else 0 end as p, 0::numeric as s
      from rrf
      union all
      select sp.d, 0, 0, 0, 0, sp.a from sp
    ) x
    group by x.d
  ),
  al as (
    select rr.layer, rr.amount, rr.zone, rr.channel, rr.seller, rr.territory, rr.intl, rr.subgroup, rr.segment from rr
    union all
    select 'p', st.amount, st.zone, st.channel, st.seller, st.territory, st.intl, st.subgroup, null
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
      -- Cada corte se filtra por los demás, no por sí mismo: su tablero sigue mostrando todas sus filas.
      and public.forecast_row_matches(p_filters, d.dim, x.layer, x.zone, x.channel, x.seller, x.territory, x.intl, x.subgroup, x.segment)
    group by d.dim, d.k
  ),
  un as (
    select stf.unit_key as k, min(stf.unit_name) as nm, bool_or(stf.pooled) as pl, min(stf.channel) as ch, count(distinct stf.month_start)::int as mo,
           sum(stf.base) as b, sum(stf.placed) as p, sum(stf.amount) as a
    from stf group by stf.unit_key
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
revoke execute on function public.forecast_real_bundle(text, date, uuid, text, text, jsonb) from public, anon;
grant execute on function public.forecast_real_bundle(text, date, uuid, text, text, jsonb) to authenticated;

-- Los clientes de una fila de la composición, con los mismos filtros de pantalla (menos el del propio corte).
drop function public.forecast_real_breakdown_customers(text, date, text, text, uuid, int, text, text);
create function public.forecast_real_breakdown_customers(
  p_period_type text, p_period_start date, p_dimension text, p_key text, p_user uuid default null, p_top int default 25,
  p_market text default null, p_channel text default null, p_filters jsonb default null)
returns table (key text, name text, invoiced numeric, backlog numeric, opportunities numeric, projected numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_user is null and not public.sap_sales_sees_all() then
    return;
  end if;
  if p_user is not null and not public.can_see_goal(p_user) then
    return;
  end if;
  return query
  select coalesce(public.sap_customer_root(x.card_code), 'Sin cliente'),
         -- El nombre de la proyección es el del cliente (o el de la bolsa): va primero si existe.
         coalesce((array_agg(x.customer_name order by (x.layer = 'p') desc, x.amount desc) filter (where x.customer_name is not null))[1], 'Sin cliente'),
         coalesce(sum(x.amount) filter (where x.layer = 'i'), 0),
         coalesce(sum(x.amount) filter (where x.layer = 'b'), 0),
         coalesce(sum(x.amount) filter (where x.layer = 'o'), 0),
         coalesce(sum(x.amount) filter (where x.layer = 'p'), 0)
  from public.forecast_all_rows(p_period_type, p_period_start, p_user) x
  cross join lateral (values
    ('zone', coalesce(nullif(trim(x.zone), ''), 'Sin zona')),
    ('channel', coalesce(nullif(trim(x.channel), ''), 'Sin canal')),
    ('seller', coalesce(nullif(trim(x.seller), ''), 'Sin vendedor')),
    ('group', case when x.layer <> 'o' and x.channel = 'Canal Constructores' and not x.intl
                   then 'Constructores · ' || coalesce(nullif(trim(x.segment), ''), 'Sin segmento')
                   else coalesce(nullif(trim(x.subgroup), ''), 'Sin subgrupo') end),
    ('country', case when x.intl then coalesce(nullif(trim(x.territory), ''), 'Sin país') end)
  ) d(dim, k)
  where d.dim = p_dimension and d.k = p_key
    and (p_market is null or x.intl = (p_market = 'internacional'))
    and (p_channel is null or coalesce(nullif(trim(x.channel), ''), 'Sin canal') = p_channel)
    and public.forecast_row_matches(p_filters, p_dimension, x.layer, x.zone, x.channel, x.seller, x.territory, x.intl, x.subgroup, x.segment)
  group by 1
  order by sum(x.amount) desc
  limit greatest(1, least(coalesce(p_top, 25), 200));
end;
$$;
revoke execute on function public.forecast_real_breakdown_customers(text, date, text, text, uuid, int, text, text, jsonb) from public, anon;
grant execute on function public.forecast_real_breakdown_customers(text, date, text, text, uuid, int, text, text, jsonb) to authenticated;
