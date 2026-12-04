-- Mercado internacional en dólares o en pesos, y metas del exterior en USD.
--
-- 1. Tableros de ventas. El mapa ya mostraba el exterior en dólares (pesos de cada factura entre la TRM de su día) y los
--    demás tableros en pesos, así que el crecimiento no coincidía: la diferencia es la tasa de cambio. Ahora todos los
--    cortes traen también su valor en dólares (`usd`, `prev_usd`, `total_usd`, `late_usd`, `top_total_usd`) y la
--    pantalla elige la moneda. Son campos nuevos: los que ya existían no cambian.
--    `usd_gaps` dice cuántas ventas al exterior no tienen TRM de su día: con alguna, no hay lectura en dólares.
-- 2. TRM de presupuesto. Financiera fija una TRM por año para pasar a pesos el presupuesto del exterior
--    (`budget_rates`). No es la TRM diaria: es la tasa con la que se comprometió el presupuesto.
-- 3. Metas en USD. Una meta de «Ventas facturadas (SAP)» puede fijarse en dólares: es la meta del mercado
--    internacional (de la compañía o de un asesor) y se mide con la venta al exterior en dólares. Su equivalente en
--    pesos es la meta por la TRM de presupuesto del año; lo facturado en pesos, a la TRM de cada día.

-- ---------------------------------------------------------------------------
-- 1. Ventas: dólares en todos los cortes
-- ---------------------------------------------------------------------------
create or replace function public.sap_sales_dashboard(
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
  -- La TRM de cada día con ventas al exterior se busca una vez por día, no una vez por línea de venta.
  fx as materialized (
    select d.d, public.exchange_rate_on('USD', d.d) as rate
    from (select distinct s.sale_date as d
          from public.sap_sales s cross join ctx
          where (s.sale_date between p_from and p_to or (ctx.available and s.sale_date between ctx.r_from and ctx.r_to))
            and public.sap_is_international(s.zone, s.card_code)) d
  ),
  v as materialized (
    select s.amount, s.invoice, s.card_code, s.customer_root, s.customer_name, s.sale_date,
           coalesce(s.channel, 'Sin canal') as channel, coalesce(s.zone, 'Sin zona') as zone,
           coalesce(s.seller, 'Sin vendedor') as seller, coalesce(nullif(trim(s.territory), ''), 'Sin país') as territory,
           public.sap_is_international(s.zone, s.card_code) as is_intl,
           coalesce(nullif(trim(s.family), ''), 'Sin familia') as family,
           public.sap_sales_group_label(s.channel, s.zone, s.card_code, s.segment, s.subgroup) as grp,
           -- En dólares: el valor en pesos dividido por la TRM del día de la factura (solo mercado internacional).
           case when public.sap_is_international(s.zone, s.card_code) then s.amount / nullif(fx.rate, 0) end as usd,
           s.sale_date between p_from and p_to as is_cur,
           ctx.available and s.sale_date between ctx.r_from and ctx.r_to
             and (ctx.mode = 'year' or extract(day from s.sale_date) between ctx.d_from and ctx.d_to) as is_ref,
           (cardinality(flt.channels) = 0 or coalesce(s.channel, 'Sin canal') = any (flt.channels)) as m_ch,
           (cardinality(flt.zones) = 0 or coalesce(s.zone, 'Sin zona') = any (flt.zones)) as m_zo,
           (cardinality(flt.sellers) = 0 or coalesce(s.seller, 'Sin vendedor') = any (flt.sellers)) as m_se,
           (cardinality(flt.families) = 0 or coalesce(nullif(trim(s.family), ''), 'Sin familia') = any (flt.families)) as m_fa,
           (cardinality(flt.groups) = 0 or public.sap_sales_group_label(s.channel, s.zone, s.card_code, s.segment, s.subgroup) = any (flt.groups)) as m_gr,
           (cardinality(flt.countries) = 0 or (public.sap_is_international(s.zone, s.card_code)
              and coalesce(nullif(trim(s.territory), ''), 'Sin país') = any (flt.countries))) as m_co,
           (cardinality(flt.customers) = 0 or s.customer_root = any (flt.customers)) as m_cu,
           -- Meses elegidos: las líneas del periodo, por su mes; las de la comparación con el año anterior, por el mismo
           -- mes un año después (marzo se compara con marzo). Frente al promedio de meses anteriores no aplica.
           (cardinality(flt.months) = 0
              or (s.sale_date between p_from and p_to and to_char(s.sale_date, 'YYYY-MM') = any (flt.months))
              or (not (s.sale_date between p_from and p_to)
                  and (ctx.mode <> 'year' or to_char((s.sale_date + interval '1 year')::date, 'YYYY-MM') = any (flt.months)))) as m_mo
    from public.sap_sales s cross join ctx cross join flt
    left join fx on fx.d = s.sale_date
    where (s.sale_date between p_from and p_to or (ctx.available and s.sale_date between ctx.r_from and ctx.r_to))
      and (ctx.of_owner is null or s.seller = any (ctx.of_owner))
      and (ctx.sees_all or s.seller = any (ctx.mine))
      and (p_market is null or (p_market = 'international') = public.sap_is_international(s.zone, s.card_code))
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

-- Sucursales de un cliente: también en dólares. Cambia lo que devuelve, así que se crea de nuevo con sus permisos.
-- Sucursales de un cliente, con la misma selección (menos la de clientes).
drop function public.sap_sales_branches(text, date, date, uuid, text, jsonb);
create function public.sap_sales_branches(
  p_key text, p_from date, p_to date, p_owner uuid default null, p_market text default null, p_filters jsonb default '{}'::jsonb)
returns table (card_code text, customer_name text, seller text, amount numeric, prev numeric, account_id uuid,
               usd numeric, prev_usd numeric)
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
  v as (
    select s.card_code, s.customer_name, s.seller, s.amount, s.sale_date between p_from and p_to as is_cur,
           case when public.sap_is_international(s.zone, s.card_code) then s.amount / nullif(public.exchange_rate_on('USD', s.sale_date), 0) end as usd,
           ctx.available and s.sale_date between ctx.r_from and ctx.r_to
             and (ctx.mode = 'year' or extract(day from s.sale_date) between ctx.d_from and ctx.d_to) as is_ref,
           (cardinality(flt.channels) = 0 or coalesce(s.channel, 'Sin canal') = any (flt.channels)) as m_ch,
           (cardinality(flt.zones) = 0 or coalesce(s.zone, 'Sin zona') = any (flt.zones)) as m_zo,
           (cardinality(flt.sellers) = 0 or coalesce(s.seller, 'Sin vendedor') = any (flt.sellers)) as m_se,
           (cardinality(flt.families) = 0 or coalesce(nullif(trim(s.family), ''), 'Sin familia') = any (flt.families)) as m_fa,
           (cardinality(flt.groups) = 0 or public.sap_sales_group_label(s.channel, s.zone, s.card_code, s.segment, s.subgroup) = any (flt.groups)) as m_gr,
           (cardinality(flt.countries) = 0 or (public.sap_is_international(s.zone, s.card_code)
              and coalesce(nullif(trim(s.territory), ''), 'Sin país') = any (flt.countries))) as m_co,
           (cardinality(flt.customers) = 0 or s.customer_root = any (flt.customers)) as m_cu,
           -- Meses elegidos: las líneas del periodo, por su mes; las de la comparación con el año anterior, por el mismo
           -- mes un año después (marzo se compara con marzo). Frente al promedio de meses anteriores no aplica.
           (cardinality(flt.months) = 0
              or (s.sale_date between p_from and p_to and to_char(s.sale_date, 'YYYY-MM') = any (flt.months))
              or (not (s.sale_date between p_from and p_to)
                  and (ctx.mode <> 'year' or to_char((s.sale_date + interval '1 year')::date, 'YYYY-MM') = any (flt.months)))) as m_mo
    from public.sap_sales s cross join ctx cross join flt
    where s.customer_root = p_key
      and (s.sale_date between p_from and p_to or (ctx.available and s.sale_date between ctx.r_from and ctx.r_to))
      and (ctx.of_owner is null or s.seller = any (ctx.of_owner))
      and (ctx.sees_all or s.seller = any (ctx.mine))
      and (p_market is null or (p_market = 'international') = public.sap_is_international(s.zone, s.card_code))
  ), b as (
    select v.card_code, max(v.customer_name) filter (where v.is_cur) as customer_name, max(v.seller) filter (where v.is_cur) as seller,
           sum(v.amount) filter (where v.is_cur) as amount, sum(v.amount) filter (where v.is_ref) as ref_amount,
           sum(v.usd) filter (where v.is_cur) as usd, sum(v.usd) filter (where v.is_ref) as ref_usd
    from v where v.m_mo and v.m_ch and v.m_zo and v.m_se and v.m_fa and v.m_gr and v.m_co
    group by v.card_code
    having count(*) filter (where v.is_cur) > 0
  )
  select b.card_code, b.customer_name, b.seller, b.amount,
         (select case when ctx.available then coalesce(b.ref_amount, 0) / ctx.months end from ctx),
         (select a.id from public.accounts a where a.sap_card_code = b.card_code and public.can_read_record('accounts', a.owner_id) limit 1),
         b.usd, (select case when ctx.available then coalesce(b.ref_usd, 0) / ctx.months end from ctx)
  from b order by b.amount desc;
$$;
revoke execute on function public.sap_sales_branches(text, date, date, uuid, text, jsonb) from public, anon;
grant execute on function public.sap_sales_branches(text, date, date, uuid, text, jsonb) to authenticated;

-- Salud de la base de clientes: lo que pesa cada cliente, también en dólares (solo con el mercado internacional).
create or replace function public.sap_customer_health(
  p_owner uuid default null, p_market text default null, p_filters jsonb default '{}'::jsonb,
  p_top int default 12, p_ref date default null)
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
           public.jsonb_texts(p_filters -> 'customers') as customers
  ),
  ctx as materialized (
    select public.sap_sales_sees_all() as sees_all,
           coalesce((select array_agg(x.seller) from public.sap_sellers x where x.user_id is not null and public.can_access_owner(x.user_id)), '{}'::text[]) as mine,
           case when p_owner is null then null
                else coalesce((select array_agg(x.seller) from public.sap_sellers x where x.user_id = p_owner), '{}'::text[]) end as of_owner,
           -- Mes de referencia: el mes en curso; si las ventas cargadas van atrás, el mes siguiente al último cargado.
           coalesce(date_trunc('month', p_ref)::date,
                    date_trunc('month', least((now() at time zone 'America/Bogota')::date,
                                              (select max(s.sale_date) from public.sap_sales s) + 4))::date) as ref
  ),
  -- Solo con el mercado internacional: la TRM de cada día, una vez por día. Para los días anteriores a la primera
  -- TRM cargada se usa esa primera (aquí solo pesa en lo que compraba un cliente perdido).
  fx as materialized (
    select d.d, coalesce(public.exchange_rate_on('USD', d.d),
                         (select r.rate from public.exchange_rates r where r.currency = 'USD' order by r.valid_from limit 1)) as rate
    from (select distinct s.sale_date as d from public.sap_sales s cross join ctx
          where p_market = 'international'
            and s.sale_date >= (ctx.ref - interval '24 months')::date and s.sale_date < (ctx.ref + interval '1 month')::date
            and public.sap_is_international(s.zone, s.card_code)) d
  ),
  bm as (
    select s.customer_root as root, date_trunc('month', s.sale_date)::date as m, sum(s.amount) as a,
           sum(s.amount / nullif(fx.rate, 0)) as u,
           (array_agg(s.customer_name order by s.amount desc) filter (where s.customer_name is not null))[1] as nm
    from public.sap_sales s cross join ctx cross join flt
    left join fx on fx.d = s.sale_date
    where s.customer_root is not null
      and s.sale_date >= (ctx.ref - interval '24 months')::date and s.sale_date < (ctx.ref + interval '1 month')::date
      and (ctx.of_owner is null or s.seller = any (ctx.of_owner))
      and (ctx.sees_all or s.seller = any (ctx.mine))
      and (p_market is null or (p_market = 'international') = public.sap_is_international(s.zone, s.card_code))
      and (cardinality(flt.channels) = 0 or coalesce(s.channel, 'Sin canal') = any (flt.channels))
      and (cardinality(flt.zones) = 0 or coalesce(s.zone, 'Sin zona') = any (flt.zones))
      and (cardinality(flt.sellers) = 0 or coalesce(s.seller, 'Sin vendedor') = any (flt.sellers))
      and (cardinality(flt.families) = 0 or coalesce(nullif(trim(s.family), ''), 'Sin familia') = any (flt.families))
      and (cardinality(flt.groups) = 0 or public.sap_sales_group_label(s.channel, s.zone, s.card_code, s.segment, s.subgroup) = any (flt.groups))
      and (cardinality(flt.countries) = 0 or (public.sap_is_international(s.zone, s.card_code)
             and coalesce(nullif(trim(s.territory), ''), 'Sin país') = any (flt.countries)))
      and (cardinality(flt.customers) = 0 or s.customer_root = any (flt.customers))
    group by 1, 2
  ),
  st as (
    select b.root,
           coalesce(sum(b.a) filter (where b.m >= (ctx.ref - interval '12 months')::date and b.m < ctx.ref), 0) as s12,
           count(*) filter (where b.a > 0 and b.m >= (ctx.ref - interval '12 months')::date and b.m < ctx.ref) as np,
           coalesce(sum(b.a) filter (where b.m < (ctx.ref - interval '12 months')::date), 0) as sprev,
           sum(b.u) filter (where b.m >= (ctx.ref - interval '12 months')::date and b.m < ctx.ref) as u12,
           sum(b.u) filter (where b.m < (ctx.ref - interval '12 months')::date) as uprev,
           count(*) filter (where b.a > 0 and b.m < (ctx.ref - interval '12 months')::date) as nprev,
           max(b.m) filter (where b.a > 0 and b.m < (ctx.ref - interval '12 months')::date) as lprev,
           coalesce(sum(b.a) filter (where b.m >= ctx.ref), 0) as cur,
           (array_agg(b.nm order by b.m desc) filter (where b.nm is not null))[1] as nm
    from bm b cross join ctx
    group by b.root
  ),
  ac as (
    -- Meses de compra de los 12 meses, y el último (que puede ser el mes en curso).
    select b.root, count(*) filter (where b.m < ctx.ref)::int as n, max(b.m) as lm
    from bm b join st s on s.root = b.root cross join ctx
    where b.m >= (ctx.ref - interval '12 months')::date and s.np > 0 and s.s12 > 0 and b.a > 0 and b.a >= 0.3 * s.s12 / s.np
    group by b.root
  ),
  cl as (
    select s.root, s.nm, s.s12, s.sprev, s.u12, s.uprev, s.nprev, s.cur, coalesce(a.n, 0) as n,
           coalesce(a.lm, s.lprev) as lm,
           case when coalesce(a.n, 0) >= 8 then 1 when coalesce(a.n, 0) >= 2 then greatest(2, round(12.0 / a.n))::int end as iv,
           (extract(year from age(ctx.ref, coalesce(a.lm, s.lprev))) * 12 + extract(month from age(ctx.ref, coalesce(a.lm, s.lprev))))::int as gap
    from st s left join ac a on a.root = s.root cross join ctx
  ),
  r as (
    select c.*,
           case when c.n >= 2 and c.gap <= c.iv then 'active'
                when c.n >= 2 and c.gap <= 2 * c.iv then 'risk'
                when c.n >= 2 then 'inactive'
                when c.s12 <= 0 and c.cur <= 0 then case when c.nprev >= 2 then 'lost' end
                else 'occasional' end as status
    from cl c
  ),
  k as (
    -- Lo que pesa cada cliente: su venta de los 12 meses; la de un perdido, la de los 12 meses anteriores.
    select r.*, case when r.status = 'lost' then r.sprev else r.s12 end as amount,
           case when r.status = 'lost' then r.uprev else r.u12 end as usd
    from r where r.status is not null
  )
  select jsonb_build_object(
    'ref', (select to_char(ctx.ref, 'YYYY-MM') from ctx),
    'groups', coalesce((select jsonb_agg(jsonb_build_object('key', g.status, 'customers', g.customers, 'amount', g.amount, 'usd', g.usd))
                        from (select k.status, count(*) as customers, sum(k.amount) as amount, sum(k.usd) as usd from k group by 1) g), '[]'::jsonb),
    'list', coalesce((select jsonb_agg(jsonb_build_object('key', t.root, 'name', t.nm, 'status', t.status, 'interval', t.iv,
                                                           'last', to_char(t.lm, 'YYYY-MM'), 'gap', t.gap, 'amount', t.amount, 'usd', t.usd)
                                        order by t.amount desc)
                      from (select * from k where k.status in ('risk', 'inactive', 'lost') and k.amount > 0
                            order by k.amount desc limit greatest(1, least(coalesce(p_top, 12), 100))) t), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------------
-- 2. TRM de presupuesto por año
-- ---------------------------------------------------------------------------
create table public.budget_rates (
  year int primary key check (year between 2000 and 2100),
  rate numeric(14, 4) not null check (rate > 0),
  updated_by uuid default auth.uid() references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
comment on table public.budget_rates is 'TRM de presupuesto: pesos por dólar con los que financiera pasó a pesos el presupuesto del exterior de ese año.';
create trigger budget_rates_updated_at before update on public.budget_rates
  for each row execute function public.set_updated_at();
alter table public.budget_rates enable row level security;
-- La ve quien ve los indicadores; la fija quien define las metas de la compañía.
create policy "trm de presupuesto: ver" on public.budget_rates for select to authenticated
  using ((select public.has_perm('system', 'view_dashboards')));
create policy "trm de presupuesto: crear" on public.budget_rates for insert to authenticated
  with check ((select public.has_perm('system', 'manage_users')));
create policy "trm de presupuesto: editar" on public.budget_rates for update to authenticated
  using ((select public.has_perm('system', 'manage_users'))) with check ((select public.has_perm('system', 'manage_users')));
create policy "trm de presupuesto: borrar" on public.budget_rates for delete to authenticated
  using ((select public.has_perm('system', 'manage_users')));
grant select, insert, update, delete on public.budget_rates to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Metas en USD (mercado internacional)
-- ---------------------------------------------------------------------------
alter table public.sales_goals
  add column currency text not null default 'COP' check (currency in ('COP', 'USD')),
  -- En dólares solo se fija la meta de ventas facturadas: es la del mercado internacional.
  add constraint sales_goals_usd_invoiced check (currency = 'COP' or metric = 'invoiced_amount');
comment on column public.sales_goals.currency is 'COP: meta en pesos (toda la venta). USD: meta del mercado internacional, en dólares.';
-- Una persona (o la compañía) puede tener las dos: la total en pesos y la del exterior en dólares.
drop index public.sales_goals_unique;
create unique index sales_goals_unique on public.sales_goals
  (coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid), metric, period_type, period_start, currency);

-- Avance de las metas: ahora dice la moneda de cada una. Una meta en USD se mide con la venta al exterior en dólares
-- (TRM del día de cada factura) y trae además su lectura en pesos: `target_cop` es la meta por la TRM de presupuesto
-- del año, y `actual_cop` lo facturado en pesos. En una meta en pesos, `target_cop` y `actual_cop` repiten la meta y
-- el avance. Cambia lo que devuelve, así que se crea de nuevo con sus permisos.
drop function public.goal_progress(text, date);
create function public.goal_progress(p_period_type text, p_period_start date)
returns table (goal_id uuid, user_id uuid, user_name text, metric text, target numeric, actual numeric, period_end date,
               currency text, target_cop numeric, actual_cop numeric, budget_rate numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with g as (
    select sg.*, public.goal_period_end(sg.period_type, sg.period_start) as pend
    from public.sales_goals sg
    where sg.period_type = p_period_type and sg.period_start = p_period_start and public.can_see_goal(sg.user_id)
  ), a as (
    select g.*,
      case
        when g.metric = 'won_amount' then
          case when g.user_id is null then
            coalesce((select sum(o.amount) from public.opportunities o
              where o.is_won and o.close_date between g.period_start and g.pend), 0)
          else
            coalesce((select sum(o.amount * c.percent / 100) from public.opportunities o
              join public.opportunity_credit c on c.opportunity_id = o.id and c.user_id = g.user_id
              where o.is_won and o.close_date between g.period_start and g.pend), 0)
          end
        -- Meta en dólares: la venta al exterior, cada día a su TRM (la TRM se busca una vez por día).
        when g.metric = 'invoiced_amount' and g.currency = 'USD' then
          coalesce((select sum(d.cop / nullif(public.exchange_rate_on('USD', d.day), 0))
            from (select s.sale_date as day, sum(s.amount) as cop from public.sap_sales s
                  where s.sale_date between g.period_start and g.pend and public.sap_is_international(s.zone, s.card_code)
                    and (g.user_id is null or s.seller in (select x.seller from public.sap_sellers x where x.user_id = g.user_id))
                  group by 1) d), 0)
        -- Facturación neta de SAP: la de los vendedores de SAP relacionados con la persona; la de la compañía, toda.
        when g.metric = 'invoiced_amount' then coalesce((select sum(s.amount) from public.sap_sales s
          where s.sale_date between g.period_start and g.pend
            and (g.user_id is null or s.seller in (select x.seller from public.sap_sellers x where x.user_id = g.user_id))), 0)
        when g.metric = 'won_count' then (select count(distinct o.id) from public.opportunities o
          left join public.opportunity_credit c on c.opportunity_id = o.id
          where o.is_won and o.close_date between g.period_start and g.pend and (g.user_id is null or c.user_id = g.user_id))
        when g.metric = 'new_opportunities' then (select count(*) from public.opportunities o
          where (o.created_at at time zone 'America/Bogota')::date between g.period_start and g.pend and (g.user_id is null or o.owner_id = g.user_id))
        when g.metric = 'new_leads' then (select count(*) from public.leads l
          where (l.created_at at time zone 'America/Bogota')::date between g.period_start and g.pend and (g.user_id is null or l.owner_id = g.user_id))
        else (select count(*) from public.activities ac
          where ac.status = 'completed' and (ac.completed_at at time zone 'America/Bogota')::date between g.period_start and g.pend
            and (g.user_id is null or ac.owner_id = g.user_id))
      end::numeric as actual,
      case when g.currency = 'USD' then (select b.rate from public.budget_rates b where b.year = extract(year from g.period_start)::int) end as brate
    from g
  )
  select a.id, a.user_id, coalesce(nullif(p.full_name, ''), p.email, 'Compañía'), a.metric, a.target, a.actual, a.pend,
    a.currency,
    case when a.currency = 'USD' then round(a.target * a.brate, 2) else a.target end,
    case when a.currency = 'USD' then
      coalesce((select sum(s.amount) from public.sap_sales s
        where s.sale_date between a.period_start and a.pend and public.sap_is_international(s.zone, s.card_code)
          and (a.user_id is null or s.seller in (select x.seller from public.sap_sellers x where x.user_id = a.user_id))), 0)
    else a.actual end,
    a.brate
  from a
  left join public.profiles p on p.id = a.user_id
  order by a.user_id nulls first, a.metric, a.currency;
$$;
revoke execute on function public.goal_progress(text, date) from public, anon;
grant execute on function public.goal_progress(text, date) to authenticated;
