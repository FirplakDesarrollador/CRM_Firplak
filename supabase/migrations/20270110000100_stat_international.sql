-- Proyección estadística, fase 2: Canal Distribución del mercado internacional, por frecuencia de compra, con bajas
-- por mes y la lista de «Clientes por pedir».
--
-- Regla (definición de Luis): se miran los últimos 12 meses completos de cada cliente del exterior (por raíz).
--   · Un «mes de compra» es un mes con venta de al menos el 30 % de su mes promedio con venta: así las facturas
--     pequeñas que quedan de un pedido grande no cuentan como otro pedido.
--   · Mensual (8 o más meses de compra): se proyecta todos los meses su promedio mensual, menos lo ya puesto.
--   · Periódico (de 2 a 7): compra cada `12 / meses de compra` meses (mínimo 2). Se proyecta su compra usual (venta de
--     los 12 meses entre los meses de compra) en el mes en que le toca: el último mes de compra más su frecuencia. Si
--     ese mes ya pasó sin pedido, le toca en el mes en curso (va atrasado). Un pedido, entrega o factura de un mes
--     futuro que llegue al 30 % de su compra usual cuenta como la compra: no se proyecta, y la siguiente se cuenta
--     desde ahí.
--   · Ocasional o nuevo (0 o 1): van juntos en una bolsa, con el promedio mensual de todos ellos menos lo ya puesto.
-- Un administrador puede dar de baja a un cliente en un mes: ese mes no se proyecta y, si es periódico, pasa al
-- siguiente mes sin baja. Canal B2C del exterior no se proyecta.

-- Las filas del pronóstico real ganan su fecha: con ella la proyección sabe en qué mes está puesto cada valor.
drop function public.forecast_all_rows(text, date, uuid);
drop function public.forecast_real_rows(text, date, uuid);
create function public.forecast_real_rows(p_period_type text, p_period_start date, p_user uuid default null)
returns table (layer text, amount numeric, zone text, channel text, seller text, territory text, intl boolean,
               subgroup text, segment text, card_code text, customer_name text, day date)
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
           coalesce(s.subgroup, c.subgroup) as subgroup, s.segment, s.card_code, s.customer_name, s.sale_date as d
    from public.sap_sales s
    left join public.sap_customers c on c.card_code = s.card_code
    where s.sale_date between p_period_start and v_end
      and (p_user is null or s.seller in (select m.seller from mine m))
    union all
    -- Facturado después del archivo de ventas: facturas y notas crédito de SAP.
    select 'i', case when f.kind = 'credit' then -f.amount else f.amount end, coalesce(c.zone, h.zone), coalesce(c.channel, h.channel), f.seller,
           coalesce(c.territory, h.territory), public.sap_is_international(coalesce(c.zone, h.zone), f.card_code), c.subgroup, f.segment, f.card_code, f.customer_name, f.base_date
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
           coalesce(c.territory, h.territory), public.sap_is_international(coalesce(c.zone, h.zone), b.card_code), c.subgroup, b.segment, b.card_code, b.customer_name, b.forecast_date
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
           c.territory, public.sap_is_international(c.zone, a.sap_card_code), c.subgroup, null, a.sap_card_code, a.name, greatest(sc.forecast_date, v_today)
    from public.opportunities op
    join public.opportunity_schedule() sc on sc.opportunity_id = op.id
    left join public.opportunity_credit cr on cr.opportunity_id = op.id and cr.user_id = p_user
    left join public.accounts a on a.id = op.account_id
    left join public.sap_customers c on c.card_code = a.sap_card_code
    where not op.is_closed and greatest(sc.forecast_date, v_today) between p_period_start and v_end
      and (p_user is null or cr.user_id is not null)
  )
  select x.layer, x.amount, x.zone, x.channel, x.seller, x.territory, x.intl, x.subgroup, x.segment, x.card_code, x.customer_name, x.d from x;
end;
$$;
revoke execute on function public.forecast_real_rows(text, date, uuid) from public, anon, authenticated;

create table public.forecast_stat_dismissals (
  unit_key text not null,
  month_start date not null check (month_start = date_trunc('month', month_start)::date),
  note text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (unit_key, month_start)
);
alter table public.forecast_stat_dismissals enable row level security;
comment on table public.forecast_stat_dismissals is
  'Bajas de la proyección estadística: un cliente (raíz de su código SAP) que no se proyecta en un mes por decisión comercial. Solo lo escriben las funciones.';

-- Plan de la proyección internacional: una fila por cliente (o la bolsa) y mes, del mes en curso al horizonte.
-- Solo para las funciones de abajo.
create function public.forecast_stat_intl_plan()
returns table (unit_key text, unit_name text, kind text, interval_months int, ticket numeric, last_month date, due_month date,
               ordered_month date, next_month date, month_start date, base numeric, placed numeric, amount numeric,
               dismissed boolean, dismiss_note text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'America/Bogota')::date;
  v_cur date := date_trunc('month', (now() at time zone 'America/Bogota'))::date;
  v_sales_until date := (select max(s.sale_date) from public.sap_sales s);
  v_ref date;
  v_from date;
  v_last date;
  v_factor numeric;
begin
  if v_sales_until is null then
    return;
  end if;
  v_ref := date_trunc('month', least(v_today, v_sales_until + 4))::date;
  v_from := (v_ref - interval '12 months')::date;
  v_last := (v_cur + make_interval(months => public.forecast_stat_horizon()))::date;
  v_factor := public.business_days(v_today, (v_cur + interval '1 month' - interval '1 day')::date)::numeric
              / greatest(public.business_days(v_cur, (v_cur + interval '1 month' - interval '1 day')::date), 1);
  return query
  with hist as (
    select public.sap_customer_root(s.card_code) as root, date_trunc('month', s.sale_date)::date as m, s.amount as a, s.customer_name as nm
    from public.sap_sales s
    left join public.sap_customers c on c.card_code = s.card_code
    where s.sale_date >= v_from and s.sale_date < v_ref
      and coalesce(s.channel, c.channel) = 'Canal Distribución'
      and public.sap_is_international(coalesce(s.zone, c.zone), s.card_code)
  ),
  bm as (select h.root, h.m, sum(h.a) as a from hist h where h.root is not null group by h.root, h.m),
  st as (select b.root, sum(b.a) as s12, count(*) filter (where b.a > 0) as np from bm b group by b.root),
  ac as (
    select b.root, count(*)::int as n, max(b.m) as lm
    from bm b join st s on s.root = b.root
    where s.np > 0 and s.s12 > 0 and b.a > 0 and b.a >= 0.3 * s.s12 / s.np
    group by b.root
  ),
  cl as (
    select s.root, s.s12, coalesce(a.n, 0) as n, a.lm,
           case when s.s12 <= 0 or coalesce(a.n, 0) < 2 then 'pool' when a.n >= 8 then 'monthly' else 'periodic' end as k
    from st s left join ac a on a.root = s.root
  ),
  un as (
    select c.root as u, c.k, case when c.k = 'monthly' then 1 else greatest(2, round(12.0 / c.n))::int end as iv,
           case when c.k = 'monthly' then c.s12 / 12 else c.s12 / c.n end as tk, c.lm,
           coalesce((select nullif(trim(sc.name), '') from public.sap_customers sc where sc.card_code = c.root),
                    (select (array_agg(h.nm order by h.a desc) filter (where h.nm is not null))[1] from hist h where h.root = c.root), c.root) as nm
    from cl c where c.k <> 'pool'
    union all
    select 'bolsa:exterior', 'pool', 1, sum(c.s12) / 12, null::date, 'Ocasionales y nuevos · Distribución internacional'
    from cl c where c.k = 'pool' having sum(c.s12) > 0
  ),
  months as (select g::date as m from generate_series(v_cur, v_last, interval '1 month') g),
  pl as (
    select date_trunc('month', x.day)::date as m, coalesce(u.u, 'bolsa:exterior') as u, sum(x.amount) as a
    from public.forecast_real_rows('year', v_cur, null) x
    left join un u on u.u = public.sap_customer_root(x.card_code) and u.k <> 'pool'
    where x.channel = 'Canal Distribución' and x.intl and x.day < (v_last + interval '1 month')
    group by 1, 2
  ),
  -- Para un periódico, lo ya puesto en un mes futuro que llega al 30 % de su compra usual es su compra.
  od as (
    select u.u, max(p.m) as om
    from un u join pl p on p.u = u.u
    where u.k = 'periodic' and p.a >= 0.3 * u.tk
    group by u.u
  ),
  sch as (
    select u.*, o.om,
           (u.lm + make_interval(months => u.iv))::date as due,
           case when u.k = 'periodic' then (
             select min(g)::date
             from generate_series(greatest((coalesce(o.om, u.lm) + make_interval(months => u.iv))::date, v_cur)::timestamp,
                                  greatest((coalesce(o.om, u.lm) + make_interval(months => u.iv))::date, v_cur) + interval '36 months', interval '1 month') g
             where not exists (select 1 from public.forecast_stat_dismissals d where d.unit_key = u.u and d.month_start = g::date))
           when u.k = 'monthly' then (
             select min(g)::date from generate_series(v_cur::timestamp, v_cur + interval '36 months', interval '1 month') g
             where not exists (select 1 from public.forecast_stat_dismissals d where d.unit_key = u.u and d.month_start = g::date))
           end as nx
    from un u left join od o on o.u = u.u
  )
  select s.u, s.nm, s.k, s.iv, s.tk, s.lm, case when s.k = 'periodic' then s.due end, s.om, s.nx, mo.m,
         case when t.toca then s.tk else 0 end,
         greatest(coalesce(p.a, 0), 0),
         case when t.toca then greatest(s.tk - greatest(coalesce(p.a, 0), 0), 0) * case when mo.m = v_cur then v_factor else 1 end else 0 end,
         d.unit_key is not null, d.note
  from sch s
  cross join months mo
  left join pl p on p.u = s.u and p.m = mo.m
  left join public.forecast_stat_dismissals d on d.unit_key = s.u and d.month_start = mo.m
  cross join lateral (select case
      when d.unit_key is not null then false
      when s.k <> 'periodic' then true
      else mo.m >= s.nx and ((extract(year from age(mo.m, s.nx)) * 12 + extract(month from age(mo.m, s.nx)))::int % s.iv) = 0
    end as toca) t;
end;
$$;
revoke execute on function public.forecast_stat_intl_plan() from public, anon, authenticated;

-- La proyección completa: mercado nacional (fase 1) y Canal Distribución internacional (por frecuencia).
create or replace function public.forecast_stat_rows(p_period_type text, p_period_start date, p_user uuid default null)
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
  -- Mercado nacional: Canal Distribución y Canal B2C, con el promedio de 6 meses.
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
    select date_trunc('month', x.day)::date as m, case when r.root is not null then r.root else 'bolsa:' || x.channel end as u, sum(x.amount) as a
    from public.forecast_real_rows('year', v_cur, null) x
    left join regular r on r.root = public.sap_customer_root(x.card_code) and r.ch = x.channel
    where x.channel in ('Canal Distribución', 'Canal B2C') and not x.intl and x.day < (v_last + interval '1 month')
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

  -- Canal Distribución internacional: el plan por frecuencia, repartido según las ventas de los 12 meses.
  v_from := (v_ref - interval '12 months')::date;
  return query
  with pr as (select p.* from public.forecast_stat_intl_plan() p where p.month_start between v_first and v_last and p.base > 0),
  hist as (
    select public.sap_customer_root(s.card_code) as root, coalesce(s.zone, c.zone) as zo, s.seller as se,
           coalesce(nullif(trim(s.territory), ''), c.territory) as te, coalesce(s.subgroup, c.subgroup) as su, s.amount as a
    from public.sap_sales s
    left join public.sap_customers c on c.card_code = s.card_code
    where s.sale_date >= v_from and s.sale_date < v_ref
      and coalesce(s.channel, c.channel) = 'Canal Distribución'
      and public.sap_is_international(coalesce(s.zone, c.zone), s.card_code)
  ),
  combos as (
    select case when h.root in (select q.unit_key from pr q) then h.root else 'bolsa:exterior' end as u, h.zo, h.se, h.te, h.su, greatest(sum(h.a), 0) as w
    from hist h group by 1, h.zo, h.se, h.te, h.su
  ),
  shares as (select k.*, k.w / nullif(sum(k.w) over (partition by k.u), 0) as sh from combos k)
  select pr.month_start, pr.unit_key, pr.unit_name, pr.kind = 'pool', 'Canal Distribución'::text, s.zo, s.se, s.te, s.su,
         pr.base * s.sh, pr.placed * s.sh, pr.amount * s.sh
  from pr
  join shares s on s.u = pr.unit_key
  where s.sh > 0
    and (p_user is null or s.se in (select z.seller from public.sap_sellers z where z.user_id = p_user));
end;
$$;
revoke execute on function public.forecast_stat_rows(text, date, uuid) from public, anon, authenticated;

-- Las cuatro capas juntas. La proyección del exterior se marca como internacional: así sale en el corte por país.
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
  select 'p', sr.amount, sr.zone, sr.channel, sr.seller, sr.territory,
         sr.unit_key = 'bolsa:exterior' or public.sap_is_international(sr.zone, sr.unit_key), sr.subgroup, null, sr.unit_key, sr.unit_name
  from public.forecast_stat_rows(p_period_type, p_period_start, p_user) sr
  where sr.amount > 0;
$$;
revoke execute on function public.forecast_all_rows(text, date, uuid) from public, anon, authenticated;

-- «Clientes por pedir»: los clientes del exterior de Canal Distribución que se proyectan uno por uno, con su
-- frecuencia, su último mes de compra, cuándo les toca y lo que se proyecta ese mes. Misma visibilidad que el
-- pronóstico real; solo quien personaliza puede dar de baja.
create function public.forecast_due_customers(p_user uuid default null)
returns table (unit_key text, name text, country text, seller text, kind text, interval_months int, ticket numeric,
               last_month date, due_month date, ordered_month date, next_month date, status text,
               placed numeric, projected numeric, dismissals jsonb, can_adjust boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cur date := date_trunc('month', (now() at time zone 'America/Bogota'))::date;
begin
  if p_user is null and not public.sap_sales_sees_all() then
    return;
  end if;
  if p_user is not null and not public.can_see_goal(p_user) then
    return;
  end if;
  return query
  with pr as (select p.* from public.forecast_stat_intl_plan() p where p.kind <> 'pool'),
  u as (
    select p.unit_key as k, min(p.unit_name) as nm, min(p.kind) as kd, min(p.interval_months) as iv, min(p.ticket) as tk, min(p.last_month) as lm,
           min(p.due_month) as due, min(p.ordered_month) as om, min(p.next_month) as nx,
           coalesce(sum(p.placed) filter (where p.month_start = p.next_month), 0) as pl,
           coalesce(sum(p.amount) filter (where p.month_start = p.next_month), 0) as am,
           coalesce(jsonb_agg(jsonb_build_object('month', p.month_start, 'note', p.dismiss_note) order by p.month_start) filter (where p.dismissed), '[]'::jsonb) as ds
    from pr p group by p.unit_key
  ),
  who as (
    select distinct on (public.sap_customer_root(s.card_code)) public.sap_customer_root(s.card_code) as root, s.seller as se,
           coalesce(nullif(trim(s.territory), ''), c.territory) as te
    from public.sap_sales s
    left join public.sap_customers c on c.card_code = s.card_code
    where public.sap_customer_root(s.card_code) in (select u.k from u)
    order by public.sap_customer_root(s.card_code), s.sale_date desc
  )
  select u.k, u.nm, w.te, w.se, u.kd, u.iv, u.tk, u.lm, u.due, u.om, u.nx,
         case when u.kd = 'monthly' then 'monthly'
              when u.om is not null then 'ordered'
              when u.due < v_cur then 'overdue'
              when u.nx = v_cur then 'due'
              else 'upcoming' end,
         u.pl, u.am, u.ds, public.has_perm('system', 'customize')
  from u
  left join who w on w.root = u.k
  where p_user is null or w.se in (select z.seller from public.sap_sellers z where z.user_id = p_user)
  order by case when u.kd = 'monthly' then 2 when u.om is not null then 3 else 1 end, u.nx, u.tk desc;
end;
$$;
revoke execute on function public.forecast_due_customers(uuid) from public, anon;
grant execute on function public.forecast_due_customers(uuid) to authenticated;

-- Da de baja (o restaura) a un cliente de la proyección en un mes. Solo quien personaliza el sistema.
create function public.set_stat_dismissal(p_unit_key text, p_month date, p_dismissed boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cur date := date_trunc('month', (now() at time zone 'America/Bogota'))::date;
  v_month date := date_trunc('month', p_month)::date;
begin
  if not public.has_perm('system', 'customize') then
    raise exception 'Solo un administrador puede dar de baja a un cliente de la proyección.' using errcode = '42501';
  end if;
  if not coalesce(p_dismissed, false) then
    delete from public.forecast_stat_dismissals d where d.unit_key = p_unit_key and d.month_start = v_month;
    return;
  end if;
  if v_month is null or v_month < v_cur then
    raise exception 'El mes elegido ya pasó.' using errcode = '22023';
  end if;
  if v_month > (v_cur + make_interval(months => public.forecast_stat_horizon()))::date then
    raise exception 'El mes elegido está fuera de la proyección.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.forecast_stat_intl_plan() p where p.unit_key = p_unit_key and p.kind <> 'pool') then
    raise exception 'Ese cliente no está en la proyección.' using errcode = '22023';
  end if;
  insert into public.forecast_stat_dismissals (unit_key, month_start, note, created_by, created_at)
  values (p_unit_key, v_month, nullif(trim(p_note), ''), auth.uid(), now())
  on conflict (unit_key, month_start) do update set note = excluded.note, created_by = excluded.created_by, created_at = excluded.created_at;
end;
$$;
revoke execute on function public.set_stat_dismissal(text, date, boolean, text) from public, anon;
grant execute on function public.set_stat_dismissal(text, date, boolean, text) to authenticated;
