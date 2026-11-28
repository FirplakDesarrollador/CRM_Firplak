-- Proyección estadística del pronóstico (fase 1: mercado nacional de Canal Distribución y Canal B2C).
--
-- Estos canales casi no tienen oportunidades en el CRM: se proyectan con lo que cada cliente viene facturando.
--   · Base de un cliente = promedio mensual de sus ventas netas en los últimos 6 meses completos.
--   · Proyección del mes = base − lo que ya está puesto en ese mes (facturado + pedidos y entregas abiertos +
--     oportunidades abiertas), sin bajar de cero: lo puesto ya está en las otras capas del pronóstico.
--   · En el mes en curso, lo que falta se reduce según los días hábiles (lunes a viernes) que quedan.
--   · Se proyecta el mes en curso y los 6 siguientes. Los meses pasados no llevan proyección.
-- Los clientes se toman por su raíz (NIT): una cadena con muchas sucursales es un solo cliente. Se proyectan uno por
-- uno los de Canal Distribución que compraron en 4 o más de los 6 meses; los demás (ocasionales y nuevos) y todo
-- Canal B2C van como una sola bolsa por canal, con la misma regla sobre su total.
-- Nada se guarda: todo se calcula de las ventas. La proyección de cada cliente o bolsa se reparte entre zona, vendedor,
-- territorio y subgrupo en la proporción de sus ventas de esos 6 meses.

create function public.forecast_stat_window() returns int
language sql immutable set search_path = '' as $$ select 6 $$;
create function public.forecast_stat_min_months() returns int
language sql immutable set search_path = '' as $$ select 4 $$;
create function public.forecast_stat_horizon() returns int
language sql immutable set search_path = '' as $$ select 6 $$;
revoke execute on function public.forecast_stat_window() from public, anon;
revoke execute on function public.forecast_stat_min_months() from public, anon;
revoke execute on function public.forecast_stat_horizon() from public, anon;
grant execute on function public.forecast_stat_window() to authenticated;
grant execute on function public.forecast_stat_min_months() to authenticated;
grant execute on function public.forecast_stat_horizon() to authenticated;

-- Días hábiles (lunes a viernes) entre dos fechas, ambas incluidas. No descuenta festivos.
create function public.business_days(p_from date, p_to date) returns int
language sql immutable set search_path = ''
as $$ select count(*)::int from generate_series(p_from, p_to, interval '1 day') d where extract(isodow from d) < 6 $$;
revoke execute on function public.business_days(date, date) from public, anon;
grant execute on function public.business_days(date, date) to authenticated;

-- Filas de la proyección: una por mes, cliente o bolsa, y combinación de zona, vendedor, territorio y subgrupo.
-- Solo para las funciones de abajo, que comprueban la visibilidad.
create function public.forecast_stat_rows(p_period_type text, p_period_start date, p_user uuid default null)
returns table (month_start date, unit_key text, unit_name text, pooled boolean, channel text, zone text, seller text,
               territory text, subgroup text, base numeric, placed numeric, amount numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_end date := public.goal_period_end(p_period_type, p_period_start);
  v_today date := (now() at time zone 'America/Bogota')::date;
  v_cur date := date_trunc('month', (now() at time zone 'America/Bogota'))::date;
  v_sales_until date := (select max(s.sale_date) from public.sap_sales s);
  v_ref date;   -- primer mes que todavía no está completo en el archivo de ventas
  v_from date;  -- inicio de la ventana
  v_first date;
  v_last date;
  v_factor numeric;
begin
  if v_sales_until is null then
    return;
  end if;
  -- Un mes cuenta como completo si el archivo de ventas llega a sus últimos 4 días (fin de semana o festivo al cierre).
  v_ref := date_trunc('month', least(v_today, v_sales_until + 4))::date;
  v_from := (v_ref - make_interval(months => public.forecast_stat_window()))::date;
  v_first := greatest(date_trunc('month', p_period_start)::date, v_cur);
  v_last := least(date_trunc('month', v_end)::date, (v_cur + make_interval(months => public.forecast_stat_horizon()))::date);
  if v_first > v_last then
    return;
  end if;
  v_factor := public.business_days(v_today, (v_cur + interval '1 month' - interval '1 day')::date)::numeric
              / greatest(public.business_days(v_cur, (v_cur + interval '1 month' - interval '1 day')::date), 1);
  return query
  with hist as (
    select public.sap_customer_root(s.card_code) as root, coalesce(s.channel, c.channel) as ch, coalesce(s.zone, c.zone) as zo, s.seller as se,
           coalesce(nullif(trim(s.territory), ''), c.territory) as te, coalesce(s.subgroup, c.subgroup) as su,
           date_trunc('month', s.sale_date)::date as m, s.amount as a, s.customer_name as nm
    from public.sap_sales s
    left join public.sap_customers c on c.card_code = s.card_code
    where s.sale_date >= v_from and s.sale_date < v_ref
      and coalesce(s.channel, c.channel) in ('Canal Distribución', 'Canal B2C')
      and not public.sap_is_international(coalesce(s.zone, c.zone), s.card_code)
  ),
  by_month as (select h.root, h.ch, h.m, sum(h.a) as a from hist h group by h.root, h.ch, h.m),
  regular as (
    select b.root, b.ch from by_month b
    where b.ch = 'Canal Distribución' and b.root is not null
    group by b.root, b.ch
    having count(*) filter (where b.a > 0) >= public.forecast_stat_min_months() and sum(b.a) > 0
  ),
  tagged as (
    select h.*, case when r.root is not null then h.root else 'bolsa:' || h.ch end as u, (r.root is null) as pl
    from hist h left join regular r on r.root = h.root and r.ch = h.ch
  ),
  units as (
    select t.u, t.pl, sum(t.a) / public.forecast_stat_window() as b,
           (array_agg(t.nm order by t.a desc) filter (where t.nm is not null))[1] as nm, min(t.ch) as ch
    from tagged t group by t.u, t.pl
  ),
  combos as (
    select t.u, t.ch, t.zo, t.se, t.te, t.su, greatest(sum(t.a), 0) as w
    from tagged t group by t.u, t.ch, t.zo, t.se, t.te, t.su
  ),
  shares as (select k.*, k.w / nullif(sum(k.w) over (partition by k.u), 0) as sh from combos k),
  months as (select g::date as m from generate_series(v_first, v_last, interval '1 month') g),
  placed as (
    select mo.m, case when r.root is not null then r.root else 'bolsa:' || x.channel end as u, sum(x.amount) as a
    from months mo
    cross join lateral public.forecast_real_rows('month', mo.m, null) x
    left join regular r on r.root = public.sap_customer_root(x.card_code) and r.ch = x.channel
    where x.channel in ('Canal Distribución', 'Canal B2C') and not x.intl
    group by 1, 2
  ),
  gaps as (
    select mo.m, un.u, un.pl, un.b, greatest(coalesce(p.a, 0), 0) as p,
           greatest(un.b - greatest(coalesce(p.a, 0), 0), 0) * case when mo.m = v_cur then v_factor else 1 end as g,
           case when un.pl then 'Ocasionales y nuevos · ' || un.ch
                else coalesce((select nullif(trim(c.name), '') from public.sap_customers c where c.card_code = un.u), un.nm, un.u) end as nm
    from months mo
    cross join units un
    left join placed p on p.m = mo.m and p.u = un.u
    where un.b > 0
  )
  select g.m, g.u, g.nm, g.pl, s.ch, s.zo, s.se, s.te, s.su, g.b * s.sh, g.p * s.sh, g.g * s.sh
  from gaps g
  join shares s on s.u = g.u
  where s.sh > 0
    and (p_user is null or s.se in (select z.seller from public.sap_sellers z where z.user_id = p_user));
end;
$$;
revoke execute on function public.forecast_stat_rows(text, date, uuid) from public, anon, authenticated;

-- Pronóstico real día a día, ahora con la proyección estadística: repartida por igual en los días hábiles que le
-- quedan a cada mes.
drop function public.forecast_real_days(text, date, uuid);
create function public.forecast_real_days(p_period_type text, p_period_start date, p_user uuid default null)
returns table (day date, invoiced numeric, orders numeric, deliveries numeric, opportunities numeric, projected numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_end date := public.goal_period_end(p_period_type, p_period_start);
  v_today date := (now() at time zone 'America/Bogota')::date;
  -- Hasta qué día llega el archivo de ventas: lo posterior se toma de las facturas de SAP.
  v_sales_until date := coalesce((select max(s.sale_date) from public.sap_sales s), '-infinity'::date);
begin
  if p_user is null and not public.sap_sales_sees_all() then
    return;
  end if;
  if p_user is not null and not public.can_see_goal(p_user) then
    return;
  end if;
  return query
  select x.d, sum(x.i), sum(x.o), sum(x.e), sum(x.p), sum(x.s)
  from (
    select s.sale_date as d, s.amount as i, 0::numeric as o, 0::numeric as e, 0::numeric as p, 0::numeric as s
    from public.sap_sales s
    where s.sale_date between p_period_start and v_end
      and (p_user is null or s.seller in (select z.seller from public.sap_sellers z where z.user_id = p_user))
    union all
    select f.base_date, case when f.kind = 'credit' then -f.amount else f.amount end, 0, 0, 0, 0
    from public.sap_backlog f
    where f.kind in ('invoice', 'credit')
      and f.batch = (select st.batch from public.sap_backlog_state st where st.id)
      and f.base_date > v_sales_until and f.base_date between p_period_start and v_end
      and (p_user is null or f.seller in (select z.seller from public.sap_sellers z where z.user_id = p_user))
    union all
    select b.forecast_date, 0, case when b.kind = 'order' then b.amount else 0 end, case when b.kind = 'delivery' then b.amount else 0 end, 0, 0
    from public.sap_backlog_lines() b
    where b.forecast_date between p_period_start and v_end and b.amount > 0
      -- Lo vencido hace más de 30 días no suma: va en «Atrasado por revisar».
      and b.overdue_days <= public.sap_stale_days()
      and (p_user is null or public.sap_backlog_is_of(p_user, b.seller, b.card_code))
    union all
    select greatest(sc.forecast_date, v_today), 0, 0, 0, op.amount * sc.share * coalesce(c.percent, 100) / 100, 0
    from public.opportunities op
    join public.opportunity_schedule() sc on sc.opportunity_id = op.id
    left join public.opportunity_credit c on c.opportunity_id = op.id and c.user_id = p_user
    where not op.is_closed and greatest(sc.forecast_date, v_today) between p_period_start and v_end
      and (p_user is null or c.user_id is not null)
    union all
    select dd::date, 0, 0, 0, 0, r.total / w.n
    from (select sr.month_start as m, sum(sr.amount) as total from public.forecast_stat_rows(p_period_type, p_period_start, p_user) sr group by sr.month_start) r
    cross join lateral (select greatest(r.m, v_today) as d0, (r.m + interval '1 month' - interval '1 day')::date as d1) lim
    cross join lateral (select public.business_days(lim.d0, lim.d1) as n) w
    cross join lateral generate_series(lim.d0::timestamp, lim.d1::timestamp, interval '1 day') dd
    where r.total > 0 and w.n > 0 and extract(isodow from dd) < 6 and dd::date between p_period_start and v_end
  ) x
  group by x.d
  order by x.d;
end;
$$;
revoke execute on function public.forecast_real_days(text, date, uuid) from public, anon;
grant execute on function public.forecast_real_days(text, date, uuid) to authenticated;

-- Las cuatro capas juntas (facturado, pedidos y entregas, oportunidades y proyección), con su clasificación.
create function public.forecast_all_rows(p_period_type text, p_period_start date, p_user uuid default null)
returns table (layer text, amount numeric, zone text, channel text, seller text, territory text, intl boolean,
               subgroup text, segment text, card_code text, customer_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select x.layer, x.amount, x.zone, x.channel, x.seller, x.territory, x.intl, x.subgroup, x.segment, x.card_code, x.customer_name
  from public.forecast_real_rows(p_period_type, p_period_start, p_user) x
  union all
  select 'p', sr.amount, sr.zone, sr.channel, sr.seller, sr.territory, false, sr.subgroup, null, sr.unit_key, sr.unit_name
  from public.forecast_stat_rows(p_period_type, p_period_start, p_user) sr
  where sr.amount > 0;
$$;
revoke execute on function public.forecast_all_rows(text, date, uuid) from public, anon, authenticated;

drop function public.forecast_real_breakdown(text, date, uuid);
create function public.forecast_real_breakdown(p_period_type text, p_period_start date, p_user uuid default null)
returns table (dimension text, key text, invoiced numeric, backlog numeric, opportunities numeric, projected numeric)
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
  select d.dim, d.k,
         coalesce(sum(x.amount) filter (where x.layer = 'i'), 0),
         coalesce(sum(x.amount) filter (where x.layer = 'b'), 0),
         coalesce(sum(x.amount) filter (where x.layer = 'o'), 0),
         coalesce(sum(x.amount) filter (where x.layer = 'p'), 0)
  from public.forecast_all_rows(p_period_type, p_period_start, p_user) x
  cross join lateral (values
    ('zone', coalesce(nullif(trim(x.zone), ''), 'Sin zona')),
    ('channel', coalesce(nullif(trim(x.channel), ''), 'Sin canal')),
    ('seller', coalesce(nullif(trim(x.seller), ''), 'Sin vendedor')),
    -- Los constructores del mercado nacional van por el segmento del pedido o de la venta; los demás, por el subgrupo
    -- del cliente. Las oportunidades del CRM no tienen pedido todavía: van por el subgrupo de su cliente.
    ('group', case when x.layer <> 'o' and x.channel = 'Canal Constructores' and not x.intl
                   then 'Constructores · ' || coalesce(nullif(trim(x.segment), ''), 'Sin segmento')
                   else coalesce(nullif(trim(x.subgroup), ''), 'Sin subgrupo') end),
    ('country', case when x.intl then coalesce(nullif(trim(x.territory), ''), 'Sin país') end)
  ) d(dim, k)
  where d.k is not null
  group by d.dim, d.k
  order by d.dim, sum(x.amount) desc;
end;
$$;
revoke execute on function public.forecast_real_breakdown(text, date, uuid) from public, anon;
grant execute on function public.forecast_real_breakdown(text, date, uuid) to authenticated;

drop function public.forecast_real_breakdown_customers(text, date, text, text, uuid, int);
create function public.forecast_real_breakdown_customers(
  p_period_type text, p_period_start date, p_dimension text, p_key text, p_user uuid default null, p_top int default 25)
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
  group by 1
  order by sum(x.amount) desc
  limit greatest(1, least(coalesce(p_top, 25), 200));
end;
$$;
revoke execute on function public.forecast_real_breakdown_customers(text, date, text, text, uuid, int) from public, anon;
grant execute on function public.forecast_real_breakdown_customers(text, date, text, text, uuid, int) to authenticated;

-- De dónde sale la proyección del periodo: por cliente o bolsa, su base (promedio mensual por los meses proyectados),
-- lo que ya está puesto y lo que se proyecta.
create function public.forecast_stat_units(p_period_type text, p_period_start date, p_user uuid default null)
returns table (key text, name text, pooled boolean, channel text, months int, base numeric, placed numeric, projected numeric)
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
  select sr.unit_key, min(sr.unit_name), bool_or(sr.pooled), min(sr.channel), count(distinct sr.month_start)::int,
         sum(sr.base), sum(sr.placed), sum(sr.amount)
  from public.forecast_stat_rows(p_period_type, p_period_start, p_user) sr
  group by sr.unit_key
  order by sum(sr.amount) desc, sum(sr.base) desc;
end;
$$;
revoke execute on function public.forecast_stat_units(text, date, uuid) from public, anon;
grant execute on function public.forecast_stat_units(text, date, uuid) to authenticated;
