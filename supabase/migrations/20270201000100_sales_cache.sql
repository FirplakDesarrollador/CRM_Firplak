-- Indicadores más rápidos. Dos cambios, sin tocar ninguna cifra:
--
-- 1. `sap_sales_dashboard` hace menos trabajo por línea de venta: si es del exterior y su grupo se calculan una vez
--    (antes hasta tres), y la TRM de cada día se lee directo de la tabla de tasas.
-- 2. El resultado ya calculado se guarda. Las ventas de SAP solo cambian cuando se carga un mes o una TRM, así que
--    la misma consulta (mismo periodo, filtros y alcance de quien mira) se responde sin recalcular. Lo guardado se
--    descarta solo cuando cambian las ventas, los meses cargados, los vendedores, las tasas, o el nombre o código
--    SAP de una cuenta o de una persona; y, por si acaso, a la hora.

-- ---------------------------------------------------------------------------
-- 1. El cálculo, más liviano. Queda con otro nombre: lo llama solo la función que guarda el resultado.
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


alter function public.sap_sales_dashboard(date, date, int, uuid, text, jsonb) rename to sap_sales_dashboard_calc;
revoke execute on function public.sap_sales_dashboard_calc(date, date, int, uuid, text, jsonb) from public, anon, authenticated;
alter function public.sap_customer_health(uuid, text, jsonb, int, date) rename to sap_customer_health_calc;
revoke execute on function public.sap_customer_health_calc(uuid, text, jsonb, int, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Resultados guardados
-- ---------------------------------------------------------------------------
-- Versión de los datos de ventas: sube con cada cambio. Un resultado guardado solo sirve con la versión con la que
-- se calculó (va en una tabla y no en una secuencia para que suba junto con la transacción que cambia los datos).
create table public.sap_sales_cache_version (
  id boolean primary key default true check (id),
  version bigint not null default 1
);
insert into public.sap_sales_cache_version (id) values (true);
create table public.sap_sales_cache (
  key text primary key,
  version bigint not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);
comment on table public.sap_sales_cache is 'Resultados ya calculados de los tableros de ventas de SAP. Los lee y escribe solo el servidor de base de datos.';
-- Nadie los lee directo: solo las funciones de abajo.
alter table public.sap_sales_cache_version enable row level security;
alter table public.sap_sales_cache enable row level security;
revoke all on public.sap_sales_cache_version, public.sap_sales_cache from public, anon, authenticated;

create function public.sap_sales_cache_bump()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.sap_sales_cache_version set version = version + 1;
  return null;
end;
$$;
revoke execute on function public.sap_sales_cache_bump() from public, anon, authenticated;

create trigger sap_sales_cache_bump after insert or update or delete or truncate on public.sap_sales
  for each statement execute function public.sap_sales_cache_bump();
create trigger sap_sales_cache_bump after insert or update or delete or truncate on public.sap_sales_months
  for each statement execute function public.sap_sales_cache_bump();
create trigger sap_sales_cache_bump after insert or update or delete or truncate on public.sap_sellers
  for each statement execute function public.sap_sales_cache_bump();
create trigger sap_sales_cache_bump after insert or update or delete or truncate on public.exchange_rates
  for each statement execute function public.sap_sales_cache_bump();
-- De las cuentas y las personas solo importa el nombre con el que salen en los tableros: una edición cualquiera de
-- una cuenta no descarta lo guardado.
create trigger sap_sales_cache_bump_insert after insert on public.accounts
  for each row when (new.sap_card_code is not null) execute function public.sap_sales_cache_bump();
create trigger sap_sales_cache_bump_update after update on public.accounts
  for each row when (old.name is distinct from new.name or old.sap_card_code is distinct from new.sap_card_code
                     or old.parent_account_id is distinct from new.parent_account_id)
  execute function public.sap_sales_cache_bump();
create trigger sap_sales_cache_bump_delete after delete on public.accounts
  for each row when (old.sap_card_code is not null) execute function public.sap_sales_cache_bump();
create trigger sap_sales_cache_bump_update after update on public.profiles
  for each row when (old.full_name is distinct from new.full_name or old.email is distinct from new.email)
  execute function public.sap_sales_cache_bump();

-- Qué ventas alcanza a ver quien consulta: todas, o las de ciertos vendedores. Dos personas con el mismo alcance
-- comparten resultado; con alcances distintos, nunca.
create function public.sap_sales_scope_key()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when public.sap_sales_sees_all() then 'todas'
    else coalesce((select md5(string_agg(x.seller, '|' order by x.seller)) from public.sap_sellers x
                   where x.user_id is not null and public.can_access_owner(x.user_id)), 'ninguna') end;
$$;
revoke execute on function public.sap_sales_scope_key() from public, anon, authenticated;

-- Guarda un resultado y limpia lo que ya no sirve. Si no se puede escribir, no pasa nada: se devuelve lo calculado.
create function public.sap_sales_cache_put(p_key text, p_version bigint, p_result jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_result is null then return; end if;
  delete from public.sap_sales_cache c where c.version <> p_version or c.created_at < now() - interval '1 day';
  insert into public.sap_sales_cache (key, version, result) values (p_key, p_version, p_result)
  on conflict (key) do update set version = excluded.version, result = excluded.result, created_at = now();
exception when others then
  null;
end;
$$;
revoke execute on function public.sap_sales_cache_put(text, bigint, jsonb) from public, anon, authenticated;

create function public.sap_sales_dashboard(
  p_from date, p_to date, p_top int default 15, p_owner uuid default null,
  p_market text default null, p_filters jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_version bigint;
  v_key text;
  v_result jsonb;
begin
  select v.version into v_version from public.sap_sales_cache_version v;
  v_key := md5(jsonb_build_array('dashboard', p_from, p_to, p_top, p_owner, p_market, coalesce(p_filters, '{}'::jsonb),
                                 public.sap_sales_scope_key(), (now() at time zone 'America/Bogota')::date)::text);
  select c.result into v_result from public.sap_sales_cache c
  where c.key = v_key and c.version = v_version and c.created_at > now() - interval '1 hour';
  if found then return v_result; end if;
  v_result := public.sap_sales_dashboard_calc(p_from, p_to, p_top, p_owner, p_market, p_filters);
  perform public.sap_sales_cache_put(v_key, v_version, v_result);
  return v_result;
end;
$$;
comment on function public.sap_sales_dashboard(date, date, int, uuid, text, jsonb) is
  'Tablero de ventas de SAP. Devuelve el resultado guardado si los datos no han cambiado; si no, lo calcula (`sap_sales_dashboard_calc`) y lo guarda.';
revoke execute on function public.sap_sales_dashboard(date, date, int, uuid, text, jsonb) from public, anon;
grant execute on function public.sap_sales_dashboard(date, date, int, uuid, text, jsonb) to authenticated;

create function public.sap_customer_health(
  p_owner uuid default null, p_market text default null, p_filters jsonb default '{}'::jsonb,
  p_top int default 12, p_ref date default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_version bigint;
  v_key text;
  v_result jsonb;
begin
  select v.version into v_version from public.sap_sales_cache_version v;
  v_key := md5(jsonb_build_array('health', p_owner, p_market, coalesce(p_filters, '{}'::jsonb), p_top, p_ref,
                                 public.sap_sales_scope_key(), (now() at time zone 'America/Bogota')::date)::text);
  select c.result into v_result from public.sap_sales_cache c
  where c.key = v_key and c.version = v_version and c.created_at > now() - interval '1 hour';
  if found then return v_result; end if;
  v_result := public.sap_customer_health_calc(p_owner, p_market, p_filters, p_top, p_ref);
  perform public.sap_sales_cache_put(v_key, v_version, v_result);
  return v_result;
end;
$$;
comment on function public.sap_customer_health(uuid, text, jsonb, int, date) is
  'Salud de la base de clientes. Devuelve el resultado guardado si los datos no han cambiado; si no, lo calcula (`sap_customer_health_calc`) y lo guarda.';
revoke execute on function public.sap_customer_health(uuid, text, jsonb, int, date) from public, anon;
grant execute on function public.sap_customer_health(uuid, text, jsonb, int, date) to authenticated;
