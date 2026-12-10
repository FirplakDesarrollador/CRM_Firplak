-- Firplak CRM · Indicadores: la venta por día, para el acumulado de la ficha «Ventas facturadas».
-- La ficha dibujaba la misma serie mensual que «Crecimiento». Ahora compara cómo se fue acumulando la venta del
-- periodo, día a día, con la de su periodo de comparación: dice si a esta fecha se va por encima o por debajo y
-- cuándo se abrió la diferencia, y sirve también con un solo mes. `sap_sales_dashboard_calc` es la misma de
-- 20270201000100 con una clave más (`by_day`); ninguna otra cifra cambia.
create or replace function public.sap_sales_dashboard_calc(
  p_from date, p_to date, p_top int default 15, p_owner uuid default null,
  p_market text default null, p_filters jsonb default '{}'::jsonb)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with
  flt as materialized (
    select public.jsonb_texts(p_filters -> 'channels') as channels, public.jsonb_texts(p_filters -> 'zones') as zones,
           public.jsonb_texts(p_filters -> 'sellers') as sellers, public.jsonb_texts(p_filters -> 'families') as families,
           public.jsonb_texts(p_filters -> 'groups') as groups, public.jsonb_texts(p_filters -> 'countries') as countries,
           public.jsonb_texts(p_filters -> 'customers') as customers,
           public.jsonb_texts(p_filters -> 'months') as months
  ),
  ctx as materialized (
    -- Los permisos y el periodo de comparación se resuelven una sola vez, no por cada línea de venta.
    select public.sap_sales_sees_all() as sees_all,
           coalesce((select array_agg(x.seller) from public.sap_sellers x where x.user_id is not null and public.can_access_owner(x.user_id)), '{}'::text[]) as mine,
           case when p_owner is null then null
                else coalesce((select array_agg(x.seller) from public.sap_sellers x where x.user_id = p_owner), '{}'::text[]) end as of_owner,
           r.mode, r.r_from, r.r_to, greatest(r.months, 1) as months, r.available, r.d_from, r.d_to
    from public.sap_sales_reference(p_from, p_to) r
  ),
  -- La TRM de cada día con ventas se busca una vez por día, directo en la tabla de tasas (la misma regla de
  -- `exchange_rate_on`: la última tasa vigente ese día), sin recorrer antes las ventas al exterior.
  fx as materialized (
    select d.d, (select r.rate from public.exchange_rates r
                 where r.currency = 'USD' and r.valid_from <= d.d order by r.valid_from desc limit 1) as rate
    from (select distinct s.sale_date as d
          from public.sap_sales s cross join ctx
          where s.sale_date between p_from and p_to or (ctx.available and s.sale_date between ctx.r_from and ctx.r_to)) d
  ),
  v as materialized (
    select s.amount, s.invoice, s.card_code, s.customer_root, s.customer_name, s.sale_date,
           coalesce(s.channel, 'Sin canal') as channel, coalesce(s.zone, 'Sin zona') as zone,
           coalesce(s.seller, 'Sin vendedor') as seller, coalesce(nullif(trim(s.territory), ''), 'Sin país') as territory,
           s.is_intl,
           coalesce(nullif(trim(s.family), ''), 'Sin familia') as family,
           s.grp,
           -- En dólares: el valor en pesos dividido por la TRM del día de la factura (solo mercado internacional).
           case when s.is_intl then s.amount / nullif(fx.rate, 0) end as usd,
           s.sale_date between p_from and p_to as is_cur,
           ctx.available and s.sale_date between ctx.r_from and ctx.r_to
             and (ctx.mode = 'year' or extract(day from s.sale_date) between ctx.d_from and ctx.d_to) as is_ref,
           (cardinality(flt.channels) = 0 or coalesce(s.channel, 'Sin canal') = any (flt.channels)) as m_ch,
           (cardinality(flt.zones) = 0 or coalesce(s.zone, 'Sin zona') = any (flt.zones)) as m_zo,
           (cardinality(flt.sellers) = 0 or coalesce(s.seller, 'Sin vendedor') = any (flt.sellers)) as m_se,
           (cardinality(flt.families) = 0 or coalesce(nullif(trim(s.family), ''), 'Sin familia') = any (flt.families)) as m_fa,
           (cardinality(flt.groups) = 0 or s.grp = any (flt.groups)) as m_gr,
           (cardinality(flt.countries) = 0 or (s.is_intl
              and coalesce(nullif(trim(s.territory), ''), 'Sin país') = any (flt.countries))) as m_co,
           (cardinality(flt.customers) = 0 or s.customer_root = any (flt.customers)) as m_cu,
           -- Meses elegidos: las líneas del periodo, por su mes; las de la comparación con el año anterior, por el mismo
           -- mes un año después (marzo se compara con marzo). Frente al promedio de meses anteriores no aplica.
           (cardinality(flt.months) = 0
              or (s.sale_date between p_from and p_to and to_char(s.sale_date, 'YYYY-MM') = any (flt.months))
              or (not (s.sale_date between p_from and p_to)
                  and (ctx.mode <> 'year' or to_char((s.sale_date + interval '1 year')::date, 'YYYY-MM') = any (flt.months)))) as m_mo
    from (
      -- Si la línea es del exterior y a qué grupo pertenece se calcula una vez por línea (antes, varias veces).
      -- `offset 0` impide que el planificador vuelva a repartir el cálculo por cada uso.
      select x.amount, x.invoice, x.card_code, x.customer_root, x.customer_name, x.sale_date, x.channel, x.zone,
             x.seller, x.territory, x.family,
             public.sap_is_international(x.zone, x.card_code) as is_intl,
             public.sap_sales_group_label(x.channel, x.zone, x.card_code, x.segment, x.subgroup) as grp
      from public.sap_sales x cross join ctx c
      where (x.sale_date between p_from and p_to or (c.available and x.sale_date between c.r_from and c.r_to))
        and (c.of_owner is null or x.seller = any (c.of_owner))
        and (c.sees_all or x.seller = any (c.mine))
      offset 0
    ) s cross join ctx cross join flt
    left join fx on fx.d = s.sale_date
    where (p_market is null or (p_market = 'international') = s.is_intl)
  ), f as not materialized (
    -- No se vuelve a copiar: cada cifra del total lee `v` con el filtro.
    select * from v where v.m_mo and v.m_ch and v.m_zo and v.m_se and v.m_fa and v.m_gr and v.m_co and v.m_cu
  ), grupos as (
    -- Los clientes se filtran por todo menos por la selección de clientes.
    select w.key, sum(w.amount) as amount, sum(w.ref_amount) as ref_amount, sum(w.usd) as usd, sum(w.ref_usd) as ref_usd,
           count(distinct w.card_code) filter (where w.n_cur > 0) as branches,
           (array_agg(distinct w.customer_name) filter (where w.n_cur > 0 and w.customer_name is not null))[1:40] as names
    from (select v.customer_root as key, v.card_code, v.customer_name,
                 sum(v.amount) filter (where v.is_cur) as amount, sum(v.amount) filter (where v.is_ref) as ref_amount,
                 count(*) filter (where v.is_cur) as n_cur, sum(v.usd) filter (where v.is_cur) as usd, sum(v.usd) filter (where v.is_ref) as ref_usd
          from v where v.m_mo and v.m_ch and v.m_zo and v.m_se and v.m_fa and v.m_gr and v.m_co group by 1, 2, 3) w
    group by 1
    having sum(w.n_cur) > 0
  ), top as (
    select g.*,
      (select coalesce(max(pa.name), case when count(*) = 1 then max(a.name) end)
       from public.accounts a left join public.accounts pa on pa.id = a.parent_account_id
       where public.sap_customer_root(a.sap_card_code) = g.key) as crm_name
    from grupos g
    -- Los clientes elegidos siempre quedan a la vista.
    order by (g.key = any ((select customers from flt)::text[])) desc, g.amount desc
    limit greatest(1, least(coalesce(p_top, 15), 100))
  )
  select jsonb_build_object(
    'total', coalesce((select sum(amount) from f where is_cur), 0),
    'total_prev', (select case when ctx.available then coalesce((select sum(amount) from f where is_ref), 0) / ctx.months end from ctx),
    -- En dólares (mercado internacional): con la TRM del día de cada factura, igual que en el mapa.
    'total_usd', (select sum(usd) from f where is_cur),
    'total_prev_usd', (select case when ctx.available then coalesce((select sum(usd) from f where is_ref), 0) / ctx.months end from ctx),
    'invoices', (select count(distinct invoice) from f where is_cur),
    'customers', (select count(distinct customer_root) from f where is_cur),
    'compare', (select jsonb_build_object('mode', ctx.mode, 'from', ctx.r_from, 'to', ctx.r_to, 'months', ctx.months, 'available', ctx.available,
                                           'day_from', ctx.d_from, 'day_to', ctx.d_to) from ctx),
    'by_month', coalesce((select jsonb_agg(jsonb_build_object('month', m.month, 'amount', m.amount, 'late', m.late, 'usd', m.usd, 'late_usd', m.late_usd) order by m.month)
                          from (select to_char(date_trunc('month', v.sale_date), 'YYYY-MM') as month, sum(v.amount) as amount,
                                       -- Carga de fin de mes: lo facturado en los últimos siete días de cada mes.
                                       coalesce(sum(v.amount) filter (where v.sale_date > (date_trunc('month', v.sale_date) + interval '1 month' - interval '8 days')::date), 0) as late,
                                       sum(v.usd) as usd,
                                       coalesce(sum(v.usd) filter (where v.sale_date > (date_trunc('month', v.sale_date) + interval '1 month' - interval '8 days')::date), 0) as late_usd
                                from v where v.is_cur and v.m_ch and v.m_zo and v.m_se and v.m_fa and v.m_gr and v.m_co and v.m_cu group by 1) m), '[]'::jsonb),
    -- Venta por día del periodo y de su comparación, para el acumulado de la ficha «Ventas facturadas». `d` es el
    -- día contado desde el inicio: el del periodo, desde su primer día; el de la comparación, desde el primer día del
    -- año anterior o, frente al promedio de meses anteriores, por el día del mes (ya dividido entre esos meses).
    'by_day', coalesce((select jsonb_agg(jsonb_build_object('d', x.d, 'cur', x.cur, 'ref', x.ref, 'usd', x.usd, 'ref_usd', x.ref_usd) order by x.d)
                        from (select case when f.is_cur then f.sale_date - p_from
                                          when ctx.mode = 'year' then f.sale_date - ctx.r_from
                                          else extract(day from f.sale_date)::int - ctx.d_from end as d,
                                     coalesce(sum(f.amount) filter (where f.is_cur), 0) as cur,
                                     coalesce(sum(f.amount) filter (where f.is_ref), 0) / max(ctx.months) as ref,
                                     sum(f.usd) filter (where f.is_cur) as usd,
                                     sum(f.usd) filter (where f.is_ref) / max(ctx.months) as ref_usd
                              from f cross join ctx where f.is_cur or f.is_ref group by 1) x), '[]'::jsonb),
    'by_channel', coalesce((select jsonb_agg(jsonb_build_object('key', x.k, 'amount', x.amount, 'customers', x.customers,
                                             'usd', x.usd, 'prev_usd', (select case when ctx.available then coalesce(x.ref_usd, 0) / ctx.months end from ctx),
                                             'prev', (select case when ctx.available then coalesce(x.ref_amount, 0) / ctx.months end from ctx))
                                           order by x.amount desc)
                         from (select w.k, sum(w.amount) as amount, sum(w.ref_amount) as ref_amount,
                                      count(*) filter (where w.n_cur > 0 and w.customer_root is not null) as customers, sum(w.usd) as usd, sum(w.ref_usd) as ref_usd
                               from (select v.channel as k, v.customer_root, sum(v.amount) filter (where v.is_cur) as amount, sum(v.amount) filter (where v.is_ref) as ref_amount,
                                            count(*) filter (where v.is_cur) as n_cur, sum(v.usd) filter (where v.is_cur) as usd, sum(v.usd) filter (where v.is_ref) as ref_usd
                                     from v where v.m_mo and v.m_zo and v.m_se and v.m_fa and v.m_gr and v.m_co and v.m_cu group by 1, 2) w
                               group by 1 having sum(w.n_cur) > 0) x), '[]'::jsonb),
    'by_zone', coalesce((select jsonb_agg(jsonb_build_object('key', x.k, 'amount', x.amount, 'customers', x.customers,
                                             'usd', x.usd, 'prev_usd', (select case when ctx.available then coalesce(x.ref_usd, 0) / ctx.months end from ctx),
                                             'prev', (select case when ctx.available then coalesce(x.ref_amount, 0) / ctx.months end from ctx))
                                           order by x.amount desc)
                         from (select w.k, sum(w.amount) as amount, sum(w.ref_amount) as ref_amount,
                                      count(*) filter (where w.n_cur > 0 and w.customer_root is not null) as customers, sum(w.usd) as usd, sum(w.ref_usd) as ref_usd
                               from (select v.zone as k, v.customer_root, sum(v.amount) filter (where v.is_cur) as amount, sum(v.amount) filter (where v.is_ref) as ref_amount,
                                            count(*) filter (where v.is_cur) as n_cur, sum(v.usd) filter (where v.is_cur) as usd, sum(v.usd) filter (where v.is_ref) as ref_usd
                                     from v where v.m_mo and v.m_ch and v.m_se and v.m_fa and v.m_gr and v.m_co and v.m_cu group by 1, 2) w
                               group by 1 having sum(w.n_cur) > 0) x), '[]'::jsonb),
    'by_family', coalesce((select jsonb_agg(jsonb_build_object('key', x.k, 'amount', x.amount, 'customers', x.customers,
                                             'usd', x.usd, 'prev_usd', (select case when ctx.available then coalesce(x.ref_usd, 0) / ctx.months end from ctx),
                                             'prev', (select case when ctx.available then coalesce(x.ref_amount, 0) / ctx.months end from ctx))
                                           order by x.amount desc)
                         from (select w.k, sum(w.amount) as amount, sum(w.ref_amount) as ref_amount,
                                      count(*) filter (where w.n_cur > 0 and w.customer_root is not null) as customers, sum(w.usd) as usd, sum(w.ref_usd) as ref_usd
                               from (select v.family as k, v.customer_root, sum(v.amount) filter (where v.is_cur) as amount, sum(v.amount) filter (where v.is_ref) as ref_amount,
                                            count(*) filter (where v.is_cur) as n_cur, sum(v.usd) filter (where v.is_cur) as usd, sum(v.usd) filter (where v.is_ref) as ref_usd
                                     from v where v.m_mo and v.m_ch and v.m_zo and v.m_se and v.m_gr and v.m_co and v.m_cu group by 1, 2) w
                               group by 1 having sum(w.n_cur) > 0) x), '[]'::jsonb),
    'by_group', coalesce((select jsonb_agg(jsonb_build_object('key', x.k, 'amount', x.amount, 'customers', x.customers,
                                             'usd', x.usd, 'prev_usd', (select case when ctx.available then coalesce(x.ref_usd, 0) / ctx.months end from ctx),
                                             'prev', (select case when ctx.available then coalesce(x.ref_amount, 0) / ctx.months end from ctx))
                                           order by x.amount desc)
                         from (select w.k, sum(w.amount) as amount, sum(w.ref_amount) as ref_amount,
                                      count(*) filter (where w.n_cur > 0 and w.customer_root is not null) as customers, sum(w.usd) as usd, sum(w.ref_usd) as ref_usd
                               from (select v.grp as k, v.customer_root, sum(v.amount) filter (where v.is_cur) as amount, sum(v.amount) filter (where v.is_ref) as ref_amount,
                                            count(*) filter (where v.is_cur) as n_cur, sum(v.usd) filter (where v.is_cur) as usd, sum(v.usd) filter (where v.is_ref) as ref_usd
                                     from v where v.m_mo and v.m_ch and v.m_zo and v.m_se and v.m_fa and v.m_co and v.m_cu group by 1, 2) w
                               group by 1 having sum(w.n_cur) > 0) x), '[]'::jsonb),
    'by_seller', coalesce((select jsonb_agg(jsonb_build_object('key', x.k, 'amount', x.amount, 'customers', x.customers,
                                             'usd', x.usd, 'prev_usd', (select case when ctx.available then coalesce(x.ref_usd, 0) / ctx.months end from ctx),
                                             'user', (select coalesce(nullif(p.full_name, ''), p.email) from public.sap_sellers z join public.profiles p on p.id = z.user_id where z.seller = x.k),
                                             'prev', (select case when ctx.available then coalesce(x.ref_amount, 0) / ctx.months end from ctx))
                                           order by x.amount desc)
                         from (select w.k, sum(w.amount) as amount, sum(w.ref_amount) as ref_amount,
                                      count(*) filter (where w.n_cur > 0 and w.customer_root is not null) as customers, sum(w.usd) as usd, sum(w.ref_usd) as ref_usd
                               from (select v.seller as k, v.customer_root, sum(v.amount) filter (where v.is_cur) as amount, sum(v.amount) filter (where v.is_ref) as ref_amount,
                                            count(*) filter (where v.is_cur) as n_cur, sum(v.usd) filter (where v.is_cur) as usd, sum(v.usd) filter (where v.is_ref) as ref_usd
                                     from v where v.m_mo and v.m_ch and v.m_zo and v.m_fa and v.m_gr and v.m_co and v.m_cu group by 1, 2) w
                               group by 1 having sum(w.n_cur) > 0) x), '[]'::jsonb),
    'by_country', coalesce((select jsonb_agg(jsonb_build_object('key', x.k, 'amount', x.amount, 'customers', x.customers, 'usd', x.usd,
                                             'prev_usd', (select case when ctx.available then coalesce(x.ref_usd, 0) / ctx.months end from ctx),
                                             'prev', (select case when ctx.available then coalesce(x.ref_amount, 0) / ctx.months end from ctx))
                                           order by x.amount desc)
                         from (select w.k, sum(w.amount) as amount, sum(w.ref_amount) as ref_amount,
                                      count(*) filter (where w.n_cur > 0 and w.customer_root is not null) as customers, sum(w.usd) as usd, sum(w.ref_usd) as ref_usd
                               from (select v.territory as k, v.customer_root, sum(v.amount) filter (where v.is_cur) as amount, sum(v.amount) filter (where v.is_ref) as ref_amount,
                                            count(*) filter (where v.is_cur) as n_cur, sum(v.usd) filter (where v.is_cur) as usd, sum(v.usd) filter (where v.is_ref) as ref_usd
                                     from v where v.m_mo and v.m_ch and v.m_zo and v.m_se and v.m_fa and v.m_gr and v.m_cu and v.is_intl group by 1, 2) w
                               group by 1 having sum(w.n_cur) > 0) x), '[]'::jsonb),
    -- Total del mercado internacional con los demás filtros (sin la selección de país): encabezado del mapa.
    'intl', (select jsonb_build_object(
               'amount', coalesce(sum(v.amount) filter (where v.is_cur), 0), 'usd', sum(v.usd) filter (where v.is_cur),
               'prev', (select case when ctx.available then coalesce(sum(v.amount) filter (where v.is_ref), 0) / ctx.months end from ctx),
               'prev_usd', (select case when ctx.available then coalesce(sum(v.usd) filter (where v.is_ref), 0) / ctx.months end from ctx),
               'customers', count(distinct v.customer_root) filter (where v.is_cur))
             from v where v.m_mo and v.is_intl and v.m_ch and v.m_zo and v.m_se and v.m_fa and v.m_gr and v.m_cu),
    'top', coalesce((select jsonb_agg(jsonb_build_object('key', t.key, 'amount', t.amount, 'branches', t.branches, 'names', to_jsonb(t.names), 'crm_name', t.crm_name,
                                                         'usd', t.usd, 'prev_usd', (select case when ctx.available then coalesce(t.ref_usd, 0) / ctx.months end from ctx),
                                                         'prev', (select case when ctx.available then coalesce(t.ref_amount, 0) / ctx.months end from ctx))
                                      order by t.amount desc) from top t), '[]'::jsonb),
    -- Venta de todos los clientes con la selección de los demás tableros: la base de la participación de cada cliente.
    'top_total', coalesce((select sum(g.amount) from grupos g), 0),
    'top_total_usd', (select sum(g.usd) from grupos g),
    -- Desde qué fecha hay TRM: antes de ella las ventas no se pueden pasar a dólares.
    'usd_from', (select min(r.valid_from) from public.exchange_rates r where r.currency = 'USD'),
    -- Ventas al exterior sin TRM de su día, en el periodo (`cur`) y en la comparación (`ref`): con alguna, esa parte
    -- no se puede leer en dólares y la pantalla se queda en pesos (o sin crecimiento en dólares).
    'usd_gaps', (select jsonb_build_object('cur', count(*) filter (where v.is_cur), 'ref', count(*) filter (where v.is_ref))
                 from v where v.is_intl and v.usd is null),
    'loaded_at', (select max(loaded_at) from public.sap_sales_months)
  );
$$;

revoke execute on function public.sap_sales_dashboard_calc(date, date, int, uuid, text, jsonb) from public, anon, authenticated;

-- Lo ya guardado no trae la clave nueva: se descarta.
update public.sap_sales_cache_version set version = version + 1 where true;
