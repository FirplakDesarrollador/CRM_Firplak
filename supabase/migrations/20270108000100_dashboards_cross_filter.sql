-- Indicadores y Pronóstico: tableros que se filtran entre sí, dólares por país y detalle de clientes
-- (mejoras pedidas por Luis el 2026-11-28, después de revisar lo publicado).
--
--   · Indicadores: al elegir un cliente, una familia, un asesor, un subgrupo o segmento, un canal, una zona o un país,
--     todos los demás tableros muestran solo lo de esa selección. Cada tablero se filtra por la selección de los otros,
--     no por la suya (así se puede seguir eligiendo en él).
--   · Ventas por país en dólares: cada línea se divide por la TRM oficial del día de su factura. Para eso se necesita
--     la TRM histórica: backfill_exchange_rates la trae de la misma fuente oficial que la TRM diaria.
--   · Ventas por asesor: el vendedor de SAP con el usuario del CRM con el que está relacionado, o «sin relacionar».
--   · Pronóstico: cada fila de la composición por corte se puede abrir para ver sus clientes.
-- Las funciones anteriores (sap_sales_summary, sap_sales_group, sap_sales_country) se conservan: la versión publicada
-- de la app las sigue usando hasta que se despliegue la nueva.

create function public.jsonb_texts(p jsonb)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce((select array_agg(x) from jsonb_array_elements_text(case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end) x), '{}'::text[]);
$$;
revoke execute on function public.jsonb_texts(jsonb) from public, anon;
grant execute on function public.jsonb_texts(jsonb) to authenticated;

-- Subgrupo del cliente; los constructores del mercado nacional, por el segmento de la venta.
create function public.sap_sales_group_label(p_channel text, p_zone text, p_card_code text, p_segment text, p_subgroup text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_channel = 'Canal Constructores' and not public.sap_is_international(p_zone, p_card_code)
              then 'Constructores · ' || coalesce(nullif(trim(p_segment), ''), 'Sin segmento')
              else coalesce(nullif(trim(p_subgroup), ''), 'Sin subgrupo') end;
$$;
revoke execute on function public.sap_sales_group_label(text, text, text, text, text) from public, anon;
grant execute on function public.sap_sales_group_label(text, text, text, text, text) to authenticated;

-- TRM oficial histórica (Superfinanciera, datos.gov.co) desde una fecha: la misma fuente de la TRM diaria.
-- La ejecuta un administrador, o el sistema sin usuario. No toca las TRM registradas a mano de otras fechas.
create function public.backfill_exchange_rates(p_from date)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status int;
  v_content text;
  r jsonb;
  v_n int := 0;
begin
  if auth.uid() is not null and not public.has_perm('system', 'customize') then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if p_from is null or p_from < date '2015-01-01' then
    raise exception 'Fecha no válida' using errcode = '22023';
  end if;
  select h.status, h.content into v_status, v_content
  from extensions.http_get('https://www.datos.gov.co/resource/32sa-8pi3.json?$order=vigenciadesde%20ASC&$limit=5000&$where='
                           || 'vigenciadesde%20%3E%3D%20%27' || to_char(p_from, 'YYYY-MM-DD') || 'T00:00:00%27') h;
  if v_status is distinct from 200 then
    raise exception 'La Superfinanciera no respondió (HTTP %).', v_status;
  end if;
  for r in select * from jsonb_array_elements(v_content::jsonb) loop
    continue when r ->> 'valor' is null or r ->> 'vigenciadesde' is null;
    perform public.save_exchange_rate('USD', (r ->> 'vigenciadesde')::date, (r ->> 'vigenciahasta')::date,
                                      (r ->> 'valor')::numeric, 'Superfinanciera (datos.gov.co)');
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke execute on function public.backfill_exchange_rates(date) from public, anon;
grant execute on function public.backfill_exchange_rates(date) to authenticated;

-- Resumen de ventas con todos los tableros filtrándose entre sí.
-- p_filters: {"channels": [], "zones": [], "sellers": [], "families": [], "groups": [], "countries": [], "customers": []}.
create function public.sap_sales_dashboard(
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
           public.jsonb_texts(p_filters -> 'customers') as customers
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
  v as materialized (
    select s.amount, s.invoice, s.card_code, s.customer_root, s.customer_name, s.sale_date,
           coalesce(s.channel, 'Sin canal') as channel, coalesce(s.zone, 'Sin zona') as zone,
           coalesce(s.seller, 'Sin vendedor') as seller, coalesce(nullif(trim(s.territory), ''), 'Sin país') as territory,
           public.sap_is_international(s.zone, s.card_code) as is_intl,
           coalesce(nullif(trim(s.family), ''), 'Sin familia') as family,
           public.sap_sales_group_label(s.channel, s.zone, s.card_code, s.segment, s.subgroup) as grp,
           -- En dólares: el valor en pesos dividido por la TRM del día de la factura (solo mercado internacional).
           case when public.sap_is_international(s.zone, s.card_code) then s.amount / nullif(public.exchange_rate_on('USD', s.sale_date), 0) end as usd,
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
           (cardinality(flt.customers) = 0 or s.customer_root = any (flt.customers)) as m_cu
    from public.sap_sales s cross join ctx cross join flt
    where (s.sale_date between p_from and p_to or (ctx.available and s.sale_date between ctx.r_from and ctx.r_to))
      and (ctx.of_owner is null or s.seller = any (ctx.of_owner))
      and (ctx.sees_all or s.seller = any (ctx.mine))
      and (p_market is null or (p_market = 'international') = public.sap_is_international(s.zone, s.card_code))
  ), f as materialized (
    select * from v where v.m_ch and v.m_zo and v.m_se and v.m_fa and v.m_gr and v.m_co and v.m_cu
  ), grupos as (
    -- Los clientes se filtran por todo menos por la selección de clientes.
    select v.customer_root as key,
           sum(v.amount) filter (where v.is_cur) as amount,
           sum(v.amount) filter (where v.is_ref) as ref_amount,
           count(distinct v.card_code) filter (where v.is_cur) as branches,
           (array_agg(distinct v.customer_name) filter (where v.is_cur and v.customer_name is not null))[1:40] as names
    from v where v.m_ch and v.m_zo and v.m_se and v.m_fa and v.m_gr and v.m_co group by 1
    having count(*) filter (where v.is_cur) > 0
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
    'by_month', coalesce((select jsonb_agg(jsonb_build_object('month', m.month, 'amount', m.amount) order by m.month)
                          from (select to_char(date_trunc('month', sale_date), 'YYYY-MM') as month, sum(amount) as amount from f where is_cur group by 1) m), '[]'::jsonb),
    'by_channel', coalesce((select jsonb_agg(jsonb_build_object('key', x.k, 'amount', x.amount, 'customers', x.customers,
                                             'prev', (select case when ctx.available then coalesce(x.ref_amount, 0) / ctx.months end from ctx))
                                           order by x.amount desc)
                         from (select v.channel as k, sum(v.amount) filter (where v.is_cur) as amount, sum(v.amount) filter (where v.is_ref) as ref_amount,
                                      count(distinct v.customer_root) filter (where v.is_cur) as customers,
                                      sum(v.usd) filter (where v.is_cur) as usd, sum(v.usd) filter (where v.is_ref) as ref_usd
                               from v where v.m_zo and v.m_se and v.m_fa and v.m_gr and v.m_co and v.m_cu group by 1 having count(*) filter (where v.is_cur) > 0) x), '[]'::jsonb),
    'by_zone', coalesce((select jsonb_agg(jsonb_build_object('key', x.k, 'amount', x.amount, 'customers', x.customers,
                                             'prev', (select case when ctx.available then coalesce(x.ref_amount, 0) / ctx.months end from ctx))
                                           order by x.amount desc)
                         from (select v.zone as k, sum(v.amount) filter (where v.is_cur) as amount, sum(v.amount) filter (where v.is_ref) as ref_amount,
                                      count(distinct v.customer_root) filter (where v.is_cur) as customers,
                                      sum(v.usd) filter (where v.is_cur) as usd, sum(v.usd) filter (where v.is_ref) as ref_usd
                               from v where v.m_ch and v.m_se and v.m_fa and v.m_gr and v.m_co and v.m_cu group by 1 having count(*) filter (where v.is_cur) > 0) x), '[]'::jsonb),
    'by_family', coalesce((select jsonb_agg(jsonb_build_object('key', x.k, 'amount', x.amount, 'customers', x.customers,
                                             'prev', (select case when ctx.available then coalesce(x.ref_amount, 0) / ctx.months end from ctx))
                                           order by x.amount desc)
                         from (select v.family as k, sum(v.amount) filter (where v.is_cur) as amount, sum(v.amount) filter (where v.is_ref) as ref_amount,
                                      count(distinct v.customer_root) filter (where v.is_cur) as customers,
                                      sum(v.usd) filter (where v.is_cur) as usd, sum(v.usd) filter (where v.is_ref) as ref_usd
                               from v where v.m_ch and v.m_zo and v.m_se and v.m_gr and v.m_co and v.m_cu group by 1 having count(*) filter (where v.is_cur) > 0) x), '[]'::jsonb),
    'by_group', coalesce((select jsonb_agg(jsonb_build_object('key', x.k, 'amount', x.amount, 'customers', x.customers,
                                             'prev', (select case when ctx.available then coalesce(x.ref_amount, 0) / ctx.months end from ctx))
                                           order by x.amount desc)
                         from (select v.grp as k, sum(v.amount) filter (where v.is_cur) as amount, sum(v.amount) filter (where v.is_ref) as ref_amount,
                                      count(distinct v.customer_root) filter (where v.is_cur) as customers,
                                      sum(v.usd) filter (where v.is_cur) as usd, sum(v.usd) filter (where v.is_ref) as ref_usd
                               from v where v.m_ch and v.m_zo and v.m_se and v.m_fa and v.m_co and v.m_cu group by 1 having count(*) filter (where v.is_cur) > 0) x), '[]'::jsonb),
    'by_seller', coalesce((select jsonb_agg(jsonb_build_object('key', x.k, 'amount', x.amount, 'customers', x.customers,
                                             'user', (select coalesce(nullif(p.full_name, ''), p.email) from public.sap_sellers z join public.profiles p on p.id = z.user_id where z.seller = x.k),
                                             'prev', (select case when ctx.available then coalesce(x.ref_amount, 0) / ctx.months end from ctx))
                                           order by x.amount desc)
                         from (select v.seller as k, sum(v.amount) filter (where v.is_cur) as amount, sum(v.amount) filter (where v.is_ref) as ref_amount,
                                      count(distinct v.customer_root) filter (where v.is_cur) as customers,
                                      sum(v.usd) filter (where v.is_cur) as usd, sum(v.usd) filter (where v.is_ref) as ref_usd
                               from v where v.m_ch and v.m_zo and v.m_fa and v.m_gr and v.m_co and v.m_cu group by 1 having count(*) filter (where v.is_cur) > 0) x), '[]'::jsonb),
    'by_country', coalesce((select jsonb_agg(jsonb_build_object('key', x.k, 'amount', x.amount, 'customers', x.customers, 'usd', x.usd,
                                             'prev_usd', (select case when ctx.available then coalesce(x.ref_usd, 0) / ctx.months end from ctx),
                                             'prev', (select case when ctx.available then coalesce(x.ref_amount, 0) / ctx.months end from ctx))
                                           order by x.amount desc)
                         from (select v.territory as k, sum(v.amount) filter (where v.is_cur) as amount, sum(v.amount) filter (where v.is_ref) as ref_amount,
                                      count(distinct v.customer_root) filter (where v.is_cur) as customers,
                                      sum(v.usd) filter (where v.is_cur) as usd, sum(v.usd) filter (where v.is_ref) as ref_usd
                               from v where v.m_ch and v.m_zo and v.m_se and v.m_fa and v.m_gr and v.m_cu and v.is_intl group by 1 having count(*) filter (where v.is_cur) > 0) x), '[]'::jsonb),
    -- Total del mercado internacional con los demás filtros (sin la selección de país): encabezado del mapa.
    'intl', (select jsonb_build_object(
               'amount', coalesce(sum(v.amount) filter (where v.is_cur), 0), 'usd', sum(v.usd) filter (where v.is_cur),
               'prev', (select case when ctx.available then coalesce(sum(v.amount) filter (where v.is_ref), 0) / ctx.months end from ctx),
               'prev_usd', (select case when ctx.available then coalesce(sum(v.usd) filter (where v.is_ref), 0) / ctx.months end from ctx),
               'customers', count(distinct v.customer_root) filter (where v.is_cur))
             from v where v.is_intl and v.m_ch and v.m_zo and v.m_se and v.m_fa and v.m_gr and v.m_cu),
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
revoke execute on function public.sap_sales_dashboard(date, date, int, uuid, text, jsonb) from public, anon;
grant execute on function public.sap_sales_dashboard(date, date, int, uuid, text, jsonb) to authenticated;

-- Sucursales de un cliente, con la misma selección (menos la de clientes).
create function public.sap_sales_branches(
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
           public.jsonb_texts(p_filters -> 'customers') as customers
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
           (cardinality(flt.customers) = 0 or s.customer_root = any (flt.customers)) as m_cu
    from public.sap_sales s cross join ctx cross join flt
    where s.customer_root = p_key
      and (s.sale_date between p_from and p_to or (ctx.available and s.sale_date between ctx.r_from and ctx.r_to))
      and (ctx.of_owner is null or s.seller = any (ctx.of_owner))
      and (ctx.sees_all or s.seller = any (ctx.mine))
      and (p_market is null or (p_market = 'international') = public.sap_is_international(s.zone, s.card_code))
  ), b as (
    select v.card_code, max(v.customer_name) filter (where v.is_cur) as customer_name, max(v.seller) filter (where v.is_cur) as seller,
           sum(v.amount) filter (where v.is_cur) as amount, sum(v.amount) filter (where v.is_ref) as ref_amount
    from v where v.m_ch and v.m_zo and v.m_se and v.m_fa and v.m_gr and v.m_co
    group by v.card_code
    having count(*) filter (where v.is_cur) > 0
  )
  select b.card_code, b.customer_name, b.seller, b.amount,
         (select case when ctx.available then coalesce(b.ref_amount, 0) / ctx.months end from ctx),
         (select a.id from public.accounts a where a.sap_card_code = b.card_code and public.can_read_record('accounts', a.owner_id) limit 1)
  from b order by b.amount desc;
$$;
revoke execute on function public.sap_sales_branches(text, date, date, uuid, text, jsonb) from public, anon;
grant execute on function public.sap_sales_branches(text, date, date, uuid, text, jsonb) to authenticated;

-- Principales clientes de un país, en pesos y en dólares, con la misma selección (menos la de país y la de clientes).
create function public.sap_sales_country_detail(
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
           public.jsonb_texts(p_filters -> 'customers') as customers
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
           (cardinality(flt.customers) = 0 or s.customer_root = any (flt.customers)) as m_cu
    from public.sap_sales s cross join ctx cross join flt
    where s.sale_date between p_from and p_to
      and public.sap_is_international(s.zone, s.card_code)
      and coalesce(nullif(trim(s.territory), ''), 'Sin país') = p_country
      and (ctx.of_owner is null or s.seller = any (ctx.of_owner))
      and (ctx.sees_all or s.seller = any (ctx.mine))
  )
  select v.customer_root, (array_agg(distinct v.customer_name) filter (where v.customer_name is not null))[1:40],
         sum(v.amount), sum(v.usd), count(distinct v.card_code)
  from v where v.m_ch and v.m_zo and v.m_se and v.m_fa and v.m_gr
  group by v.customer_root
  order by sum(v.amount) desc
  limit greatest(1, least(coalesce(p_top, 8), 50));
$$;
revoke execute on function public.sap_sales_country_detail(text, date, date, uuid, jsonb, int) from public, anon;
grant execute on function public.sap_sales_country_detail(text, date, date, uuid, jsonb, int) to authenticated;

-- Pronóstico real: las filas base de las tres capas, con su clasificación y su cliente. Solo para las funciones de
-- abajo, que comprueban la visibilidad.
create function public.forecast_real_rows(p_period_type text, p_period_start date, p_user uuid default null)
returns table (layer text, amount numeric, zone text, channel text, seller text, territory text, intl boolean,
               subgroup text, segment text, card_code text, customer_name text)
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
           coalesce(s.subgroup, c.subgroup) as subgroup, s.segment, s.card_code, s.customer_name
    from public.sap_sales s
    left join public.sap_customers c on c.card_code = s.card_code
    where s.sale_date between p_period_start and v_end
      and (p_user is null or s.seller in (select m.seller from mine m))
    union all
    -- Facturado después del archivo de ventas: facturas y notas crédito de SAP.
    select 'i', case when f.kind = 'credit' then -f.amount else f.amount end, coalesce(c.zone, h.zone), coalesce(c.channel, h.channel), f.seller,
           coalesce(c.territory, h.territory), public.sap_is_international(coalesce(c.zone, h.zone), f.card_code), c.subgroup, f.segment, f.card_code, f.customer_name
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
           coalesce(c.territory, h.territory), public.sap_is_international(coalesce(c.zone, h.zone), b.card_code), c.subgroup, b.segment, b.card_code, b.customer_name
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
           c.territory, public.sap_is_international(c.zone, a.sap_card_code), c.subgroup, null, a.sap_card_code, a.name
    from public.opportunities op
    join public.opportunity_schedule() sc on sc.opportunity_id = op.id
    left join public.opportunity_credit cr on cr.opportunity_id = op.id and cr.user_id = p_user
    left join public.accounts a on a.id = op.account_id
    left join public.sap_customers c on c.card_code = a.sap_card_code
    where not op.is_closed and greatest(sc.forecast_date, v_today) between p_period_start and v_end
      and (p_user is null or cr.user_id is not null)
  )
  select x.layer, x.amount, x.zone, x.channel, x.seller, x.territory, x.intl, x.subgroup, x.segment, x.card_code, x.customer_name from x;
end;
$$;
revoke execute on function public.forecast_real_rows(text, date, uuid) from public, anon, authenticated;

create or replace function public.forecast_real_breakdown(p_period_type text, p_period_start date, p_user uuid default null)
returns table (dimension text, key text, invoiced numeric, backlog numeric, opportunities numeric)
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
         coalesce(sum(x.amount) filter (where x.layer = 'o'), 0)
  from public.forecast_real_rows(p_period_type, p_period_start, p_user) x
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

-- Clientes de una fila de la composición del pronóstico (un corte y su valor): las tres capas por cliente, con las
-- sucursales de un mismo cliente sumadas.
create function public.forecast_real_breakdown_customers(
  p_period_type text, p_period_start date, p_dimension text, p_key text, p_user uuid default null, p_top int default 25)
returns table (key text, name text, invoiced numeric, backlog numeric, opportunities numeric)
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
         coalesce((array_agg(x.customer_name order by x.amount desc) filter (where x.customer_name is not null))[1], 'Sin cliente'),
         coalesce(sum(x.amount) filter (where x.layer = 'i'), 0),
         coalesce(sum(x.amount) filter (where x.layer = 'b'), 0),
         coalesce(sum(x.amount) filter (where x.layer = 'o'), 0)
  from public.forecast_real_rows(p_period_type, p_period_start, p_user) x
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
  where d.dim = p_dimension and d.k = p_key
  group by 1
  order by sum(x.amount) desc
  limit greatest(1, least(coalesce(p_top, 25), 200));
end;
$$;
revoke execute on function public.forecast_real_breakdown_customers(text, date, text, text, uuid, int) from public, anon;
grant execute on function public.forecast_real_breakdown_customers(text, date, text, text, uuid, int) to authenticated;
