-- Sala de mando (Indicadores): los meses también filtran, y cada mes dice cuánto se factura en su última semana.
--
-- 1. Filtro por mes. «Ventas facturadas por mes» pasa a ser un tablero como los demás: al tocar un mes (o varios), los
--    otros tableros muestran solo lo de esos meses, y el de meses sigue completo para elegir otro. Llega en la selección
--    como `months` (`YYYY-MM`), junto a canales, zonas, clientes y demás. El crecimiento compara cada mes elegido con el
--    mismo mes del año anterior. Las sucursales de un cliente y los clientes de un país respetan la misma selección.
-- 2. Carga de fin de mes. Cada mes de `by_month` trae `late`: lo facturado en sus últimos siete días.
--
-- Son las mismas funciones (misma firma, mismos permisos) con un filtro más; sin `months` no cambia ningún resultado.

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
    select w.key, sum(w.amount) as amount, sum(w.ref_amount) as ref_amount,
           count(distinct w.card_code) filter (where w.n_cur > 0) as branches,
           (array_agg(distinct w.customer_name) filter (where w.n_cur > 0 and w.customer_name is not null))[1:40] as names
    from (select v.customer_root as key, v.card_code, v.customer_name,
                 sum(v.amount) filter (where v.is_cur) as amount, sum(v.amount) filter (where v.is_ref) as ref_amount,
                 count(*) filter (where v.is_cur) as n_cur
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
    'invoices', (select count(distinct invoice) from f where is_cur),
    'customers', (select count(distinct customer_root) from f where is_cur),
    'compare', (select jsonb_build_object('mode', ctx.mode, 'from', ctx.r_from, 'to', ctx.r_to, 'months', ctx.months, 'available', ctx.available,
                                           'day_from', ctx.d_from, 'day_to', ctx.d_to) from ctx),
    'by_month', coalesce((select jsonb_agg(jsonb_build_object('month', m.month, 'amount', m.amount, 'late', m.late) order by m.month)
                          from (select to_char(date_trunc('month', v.sale_date), 'YYYY-MM') as month, sum(v.amount) as amount,
                                       -- Carga de fin de mes: lo facturado en los últimos siete días de cada mes.
                                       coalesce(sum(v.amount) filter (where v.sale_date > (date_trunc('month', v.sale_date) + interval '1 month' - interval '8 days')::date), 0) as late
                                from v where v.is_cur and v.m_ch and v.m_zo and v.m_se and v.m_fa and v.m_gr and v.m_co and v.m_cu group by 1) m), '[]'::jsonb),
    'by_channel', coalesce((select jsonb_agg(jsonb_build_object('key', x.k, 'amount', x.amount, 'customers', x.customers,
                                             'prev', (select case when ctx.available then coalesce(x.ref_amount, 0) / ctx.months end from ctx))
                                           order by x.amount desc)
                         from (select w.k, sum(w.amount) as amount, sum(w.ref_amount) as ref_amount,
                                      count(*) filter (where w.n_cur > 0 and w.customer_root is not null) as customers, sum(w.usd) as usd, sum(w.ref_usd) as ref_usd
                               from (select v.channel as k, v.customer_root, sum(v.amount) filter (where v.is_cur) as amount, sum(v.amount) filter (where v.is_ref) as ref_amount,
                                            count(*) filter (where v.is_cur) as n_cur, sum(v.usd) filter (where v.is_cur) as usd, sum(v.usd) filter (where v.is_ref) as ref_usd
                                     from v where v.m_mo and v.m_zo and v.m_se and v.m_fa and v.m_gr and v.m_co and v.m_cu group by 1, 2) w
                               group by 1 having sum(w.n_cur) > 0) x), '[]'::jsonb),
    'by_zone', coalesce((select jsonb_agg(jsonb_build_object('key', x.k, 'amount', x.amount, 'customers', x.customers,
                                             'prev', (select case when ctx.available then coalesce(x.ref_amount, 0) / ctx.months end from ctx))
                                           order by x.amount desc)
                         from (select w.k, sum(w.amount) as amount, sum(w.ref_amount) as ref_amount,
                                      count(*) filter (where w.n_cur > 0 and w.customer_root is not null) as customers, sum(w.usd) as usd, sum(w.ref_usd) as ref_usd
                               from (select v.zone as k, v.customer_root, sum(v.amount) filter (where v.is_cur) as amount, sum(v.amount) filter (where v.is_ref) as ref_amount,
                                            count(*) filter (where v.is_cur) as n_cur, sum(v.usd) filter (where v.is_cur) as usd, sum(v.usd) filter (where v.is_ref) as ref_usd
                                     from v where v.m_mo and v.m_ch and v.m_se and v.m_fa and v.m_gr and v.m_co and v.m_cu group by 1, 2) w
                               group by 1 having sum(w.n_cur) > 0) x), '[]'::jsonb),
    'by_family', coalesce((select jsonb_agg(jsonb_build_object('key', x.k, 'amount', x.amount, 'customers', x.customers,
                                             'prev', (select case when ctx.available then coalesce(x.ref_amount, 0) / ctx.months end from ctx))
                                           order by x.amount desc)
                         from (select w.k, sum(w.amount) as amount, sum(w.ref_amount) as ref_amount,
                                      count(*) filter (where w.n_cur > 0 and w.customer_root is not null) as customers, sum(w.usd) as usd, sum(w.ref_usd) as ref_usd
                               from (select v.family as k, v.customer_root, sum(v.amount) filter (where v.is_cur) as amount, sum(v.amount) filter (where v.is_ref) as ref_amount,
                                            count(*) filter (where v.is_cur) as n_cur, sum(v.usd) filter (where v.is_cur) as usd, sum(v.usd) filter (where v.is_ref) as ref_usd
                                     from v where v.m_mo and v.m_ch and v.m_zo and v.m_se and v.m_gr and v.m_co and v.m_cu group by 1, 2) w
                               group by 1 having sum(w.n_cur) > 0) x), '[]'::jsonb),
    'by_group', coalesce((select jsonb_agg(jsonb_build_object('key', x.k, 'amount', x.amount, 'customers', x.customers,
                                             'prev', (select case when ctx.available then coalesce(x.ref_amount, 0) / ctx.months end from ctx))
                                           order by x.amount desc)
                         from (select w.k, sum(w.amount) as amount, sum(w.ref_amount) as ref_amount,
                                      count(*) filter (where w.n_cur > 0 and w.customer_root is not null) as customers, sum(w.usd) as usd, sum(w.ref_usd) as ref_usd
                               from (select v.grp as k, v.customer_root, sum(v.amount) filter (where v.is_cur) as amount, sum(v.amount) filter (where v.is_ref) as ref_amount,
                                            count(*) filter (where v.is_cur) as n_cur, sum(v.usd) filter (where v.is_cur) as usd, sum(v.usd) filter (where v.is_ref) as ref_usd
                                     from v where v.m_mo and v.m_ch and v.m_zo and v.m_se and v.m_fa and v.m_co and v.m_cu group by 1, 2) w
                               group by 1 having sum(w.n_cur) > 0) x), '[]'::jsonb),
    'by_seller', coalesce((select jsonb_agg(jsonb_build_object('key', x.k, 'amount', x.amount, 'customers', x.customers,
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
                                                         'prev', (select case when ctx.available then coalesce(t.ref_amount, 0) / ctx.months end from ctx))
                                      order by t.amount desc) from top t), '[]'::jsonb),
    -- Venta de todos los clientes con la selección de los demás tableros: la base de la participación de cada cliente.
    'top_total', coalesce((select sum(g.amount) from grupos g), 0),
    -- Desde qué fecha hay TRM: antes de ella las ventas no se pueden pasar a dólares.
    'usd_from', (select min(r.valid_from) from public.exchange_rates r where r.currency = 'USD'),
    'loaded_at', (select max(loaded_at) from public.sap_sales_months)
  );
$$;

-- Sucursales de un cliente, con la misma selección (menos la de clientes).
create or replace function public.sap_sales_branches(
  p_key text, p_from date, p_to date, p_owner uuid default null, p_market text default null, p_filters jsonb default '{}'::jsonb)
returns table (card_code text, customer_name text, seller text, amount numeric, prev numeric, account_id uuid)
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
           sum(v.amount) filter (where v.is_cur) as amount, sum(v.amount) filter (where v.is_ref) as ref_amount
    from v where v.m_mo and v.m_ch and v.m_zo and v.m_se and v.m_fa and v.m_gr and v.m_co
    group by v.card_code
    having count(*) filter (where v.is_cur) > 0
  )
  select b.card_code, b.customer_name, b.seller, b.amount,
         (select case when ctx.available then coalesce(b.ref_amount, 0) / ctx.months end from ctx),
         (select a.id from public.accounts a where a.sap_card_code = b.card_code and public.can_read_record('accounts', a.owner_id) limit 1)
  from b order by b.amount desc;
$$;

-- Principales clientes de un país, con la misma selección (menos la de país y la de clientes).
create or replace function public.sap_sales_country_detail(
  p_country text, p_from date, p_to date, p_owner uuid default null, p_filters jsonb default '{}'::jsonb, p_top int default 8)
returns table (key text, names text[], amount numeric, usd numeric, branches bigint)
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
    select public.sap_sales_sees_all() as sees_all,
           coalesce((select array_agg(x.seller) from public.sap_sellers x where x.user_id is not null and public.can_access_owner(x.user_id)), '{}'::text[]) as mine,
           case when p_owner is null then null
                else coalesce((select array_agg(x.seller) from public.sap_sellers x where x.user_id = p_owner), '{}'::text[]) end as of_owner
  ),
  v as (
    select s.customer_root, s.customer_name, s.card_code, s.amount,
           s.amount / nullif(public.exchange_rate_on('USD', s.sale_date), 0) as usd,
           (cardinality(flt.channels) = 0 or coalesce(s.channel, 'Sin canal') = any (flt.channels)) as m_ch,
           (cardinality(flt.zones) = 0 or coalesce(s.zone, 'Sin zona') = any (flt.zones)) as m_zo,
           (cardinality(flt.sellers) = 0 or coalesce(s.seller, 'Sin vendedor') = any (flt.sellers)) as m_se,
           (cardinality(flt.families) = 0 or coalesce(nullif(trim(s.family), ''), 'Sin familia') = any (flt.families)) as m_fa,
           (cardinality(flt.groups) = 0 or public.sap_sales_group_label(s.channel, s.zone, s.card_code, s.segment, s.subgroup) = any (flt.groups)) as m_gr,
           (cardinality(flt.countries) = 0 or (public.sap_is_international(s.zone, s.card_code)
              and coalesce(nullif(trim(s.territory), ''), 'Sin país') = any (flt.countries))) as m_co,
           (cardinality(flt.customers) = 0 or s.customer_root = any (flt.customers)) as m_cu,
           (cardinality(flt.months) = 0 or to_char(s.sale_date, 'YYYY-MM') = any (flt.months)) as m_mo
    from public.sap_sales s cross join ctx cross join flt
    where s.sale_date between p_from and p_to
      and public.sap_is_international(s.zone, s.card_code)
      and coalesce(nullif(trim(s.territory), ''), 'Sin país') = p_country
      and (ctx.of_owner is null or s.seller = any (ctx.of_owner))
      and (ctx.sees_all or s.seller = any (ctx.mine))
  )
  select v.customer_root, (array_agg(distinct v.customer_name) filter (where v.customer_name is not null))[1:40],
         sum(v.amount), sum(v.usd), count(distinct v.card_code)
  from v where v.m_mo and v.m_ch and v.m_zo and v.m_se and v.m_fa and v.m_gr
  group by v.customer_root
  order by sum(v.amount) desc
  limit greatest(1, least(coalesce(p_top, 8), 50));
$$;
