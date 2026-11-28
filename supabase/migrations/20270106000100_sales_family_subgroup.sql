-- Indicadores: ventas por familia de productos y por subgrupo o segmento (pedido de Luis, 2026-11-28).
--
-- El archivo mensual de ventas netas trae ahora, al final, cinco columnas que la herramienta de ventas ya tenía por
-- línea: subgrupo de cliente, segmento, familia, grupo de artículo y punto de venta. Como salen del mismo archivo, los
-- tableros nuevos cuadran al peso con las ventas que ya se ven.
--   · sap_sales guarda esas cinco columnas (vacías en lo cargado antes, hasta que el agente recargue cada mes).
--   · El resumen de ventas trae los cortes por familia y por subgrupo (segmento en constructores nacional).
--   · El pronóstico real por corte usa el subgrupo y el segmento de cada venta: lo ya facturado deja de salir «Sin segmento».

alter table public.sap_sales
  add column subgroup text,
  add column segment text,
  add column family text,
  add column item_group text,
  add column store_code text;
comment on column public.sap_sales.family is 'Familia del artículo, como la trae el informe de ventas (columna FAMILIA).';
comment on column public.sap_sales.segment is 'Segmento de la venta (el del pedido en SAP). Vacío en las notas crédito.';
comment on column public.sap_sales.store_code is 'Punto de venta de la línea: el código de cliente de la tienda, en las cadenas facturadas a una sola razón social.';

-- Filas del agente: las diez columnas de siempre y, si el archivo las trae, subgrupo, segmento, familia, grupo de
-- artículo y punto de venta.
create or replace function public.sap_agent_sales_load(p_month date, p_hash text, p_rows jsonb, p_first boolean, p_last boolean)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_keep_from constant date := make_date(extract(year from (now() at time zone 'America/Bogota'))::int - 1, 1, 1);
  v_n int;
begin
  if not public.is_sap_agent() then raise exception 'Solo el agente de SAP' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 2000 then
    raise exception 'Lote no válido' using errcode = '22023';
  end if;
  if v_month < v_keep_from then
    raise exception 'Solo se guardan el año en curso y el anterior.' using errcode = '22023';
  end if;
  if p_first then
    delete from public.sap_sales where sale_date >= v_month and sale_date < v_month + interval '1 month';
  end if;
  insert into public.sap_sales (sale_date, invoice, sale_type, zone, territory, channel, seller, card_code, customer_name, amount,
                                subgroup, segment, family, item_group, store_code)
  select (r ->> 0)::date, nullif(r ->> 1, ''), nullif(r ->> 2, ''), nullif(r ->> 3, ''), nullif(r ->> 4, ''), nullif(r ->> 5, ''),
         nullif(trim(r ->> 6), ''), upper(regexp_replace(r ->> 7, '\s', '', 'g')), nullif(r ->> 8, ''), (r ->> 9)::numeric,
         nullif(trim(r ->> 10), ''), nullif(trim(r ->> 11), ''), nullif(trim(r ->> 12), ''), nullif(trim(r ->> 13), ''),
         nullif(upper(regexp_replace(coalesce(r ->> 14, ''), '\s', '', 'g')), '')
  from jsonb_array_elements(p_rows) r
  where coalesce(r ->> 7, '') <> '' and (r ->> 0)::date >= v_month and (r ->> 0)::date < v_month + interval '1 month';
  get diagnostics v_n = row_count;
  if p_last then
    insert into public.sap_sales_months (month, file_hash, row_count, loaded_at)
    values (v_month, p_hash, (select count(*) from public.sap_sales where sale_date >= v_month and sale_date < v_month + interval '1 month'), now())
    on conflict (month) do update set file_hash = excluded.file_hash, row_count = excluded.row_count, loaded_at = excluded.loaded_at;
    -- Vendedores nuevos: se relacionan solos con el usuario del mismo nombre, si hay uno solo.
    insert into public.sap_sellers (seller, user_id)
    select s.seller, public.sap_match_seller(s.seller)
    from (select distinct seller from public.sap_sales where seller is not null and sale_date >= v_month and sale_date < v_month + interval '1 month') s
    on conflict (seller) do nothing;
    -- Solo dos años: lo anterior al 1 de enero del año pasado se borra.
    delete from public.sap_sales where sale_date < v_keep_from;
    delete from public.sap_sales_months where month < v_keep_from;
  end if;
  return v_n;
end;
$$;

create or replace function public.sap_sales_summary(
  p_from date, p_to date, p_top int default 15, p_owner uuid default null,
  p_channels text[] default null, p_zones text[] default null, p_market text default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with ctx as materialized (
    -- Los permisos y el periodo de comparación se resuelven una sola vez, no por cada línea de venta.
    select public.sap_sales_sees_all() as sees_all,
           coalesce((select array_agg(x.seller) from public.sap_sellers x where x.user_id is not null and public.can_access_owner(x.user_id)), '{}'::text[]) as mine,
           case when p_owner is null then null
                else coalesce((select array_agg(x.seller) from public.sap_sellers x where x.user_id = p_owner), '{}'::text[]) end as of_owner,
           r.mode, r.r_from, r.r_to, greatest(r.months, 1) as months, r.available, r.d_from, r.d_to
    from public.sap_sales_reference(p_from, p_to) r
  ), v as materialized (
    select s.amount, s.invoice, s.card_code, s.customer_root, s.customer_name, s.sale_date,
           coalesce(s.channel, 'Sin canal') as channel, coalesce(s.zone, 'Sin zona') as zone,
           coalesce(s.seller, 'Sin vendedor') as seller, coalesce(nullif(trim(s.territory), ''), 'Sin país') as territory,
           public.sap_is_international(s.zone, s.card_code) as is_intl,
           coalesce(nullif(trim(s.family), ''), 'Sin familia') as family,
           -- Subgrupo del cliente; los constructores del mercado nacional, por el segmento de la venta.
           case when s.channel = 'Canal Constructores' and not public.sap_is_international(s.zone, s.card_code)
                then 'Constructores · ' || coalesce(nullif(trim(s.segment), ''), 'Sin segmento')
                else coalesce(nullif(trim(s.subgroup), ''), 'Sin subgrupo') end as grp,
           s.sale_date between p_from and p_to as is_cur,
           -- En el promedio de los meses anteriores cuentan los mismos días del mes que abarca el periodo.
           ctx.available and s.sale_date between ctx.r_from and ctx.r_to
             and (ctx.mode = 'year' or extract(day from s.sale_date) between ctx.d_from and ctx.d_to) as is_ref
    from public.sap_sales s cross join ctx
    where (s.sale_date between p_from and p_to or (ctx.available and s.sale_date between ctx.r_from and ctx.r_to))
      and (ctx.of_owner is null or s.seller = any (ctx.of_owner))
      and (ctx.sees_all or s.seller = any (ctx.mine))
      -- Mercado: internacional (zona Exterior o cliente del exterior) o nacional (todo lo demás).
      and (p_market is null or (p_market = 'international') = public.sap_is_international(s.zone, s.card_code))
  ), f as materialized (
    -- Con la selección de canales y de zonas aplicada.
    select * from v
    where (p_channels is null or cardinality(p_channels) = 0 or v.channel = any (p_channels))
      and (p_zones is null or cardinality(p_zones) = 0 or v.zone = any (p_zones))
  ), grupos as (
    select f.customer_root as key,
           sum(f.amount) filter (where f.is_cur) as amount,
           sum(f.amount) filter (where f.is_ref) as ref_amount,
           count(distinct f.card_code) filter (where f.is_cur) as branches,
           (array_agg(distinct f.customer_name) filter (where f.is_cur and f.customer_name is not null))[1:40] as names
    from f group by 1
    having count(*) filter (where f.is_cur) > 0
  ), top as (
    select g.*,
      -- Nombre del grupo en el CRM: la cuenta principal de alguna de sus sucursales, o la cuenta misma si es una sola.
      (select coalesce(max(pa.name), case when count(*) = 1 then max(a.name) end)
       from public.accounts a left join public.accounts pa on pa.id = a.parent_account_id
       where public.sap_customer_root(a.sap_card_code) = g.key) as crm_name
    from grupos g order by g.amount desc limit greatest(1, least(coalesce(p_top, 15), 100))
  )
  select jsonb_build_object(
    'total', coalesce((select sum(amount) from f where is_cur), 0),
    'total_prev', (select case when ctx.available then coalesce((select sum(amount) from f where is_ref), 0) / ctx.months end from ctx),
    'invoices', (select count(distinct invoice) from f where is_cur),
    'customers', (select count(*) from grupos),
    'compare', (select jsonb_build_object('mode', ctx.mode, 'from', ctx.r_from, 'to', ctx.r_to, 'months', ctx.months, 'available', ctx.available,
                                           'day_from', ctx.d_from, 'day_to', ctx.d_to) from ctx),
    'by_month', coalesce((select jsonb_agg(jsonb_build_object('month', m.month, 'amount', m.amount) order by m.month)
                          from (select to_char(date_trunc('month', sale_date), 'YYYY-MM') as month, sum(amount) as amount from f where is_cur group by 1) m), '[]'::jsonb),
    -- Cada gráfico se filtra por la selección del otro, no por la suya.
    'by_channel', coalesce((select jsonb_agg(jsonb_build_object('key', c.k, 'amount', c.amount) order by c.amount desc)
                            from (select v.channel as k, sum(v.amount) as amount from v
                                  where v.is_cur and (p_zones is null or cardinality(p_zones) = 0 or v.zone = any (p_zones)) group by 1) c), '[]'::jsonb),
    'by_zone', coalesce((select jsonb_agg(jsonb_build_object('key', z.k, 'amount', z.amount) order by z.amount desc)
                         from (select v.zone as k, sum(v.amount) as amount from v
                               where v.is_cur and (p_channels is null or cardinality(p_channels) = 0 or v.channel = any (p_channels)) group by 1) z), '[]'::jsonb),
    -- Por familia de productos y por subgrupo de cliente (o segmento, en constructores nacional).
    'by_family', coalesce((select jsonb_agg(jsonb_build_object('key', x.k, 'amount', x.amount, 'customers', x.customers,
                                             'prev', (select case when ctx.available then coalesce(x.ref_amount, 0) / ctx.months end from ctx))
                                           order by x.amount desc)
                           from (select f.family as k, sum(f.amount) filter (where f.is_cur) as amount, sum(f.amount) filter (where f.is_ref) as ref_amount,
                                        count(distinct f.customer_root) filter (where f.is_cur) as customers
                                 from f group by 1 having count(*) filter (where f.is_cur) > 0) x), '[]'::jsonb),
    'by_group', coalesce((select jsonb_agg(jsonb_build_object('key', x.k, 'amount', x.amount, 'customers', x.customers,
                                            'prev', (select case when ctx.available then coalesce(x.ref_amount, 0) / ctx.months end from ctx))
                                          order by x.amount desc)
                          from (select f.grp as k, sum(f.amount) filter (where f.is_cur) as amount, sum(f.amount) filter (where f.is_ref) as ref_amount,
                                       count(distinct f.customer_root) filter (where f.is_cur) as customers
                                from f group by 1 having count(*) filter (where f.is_cur) > 0) x), '[]'::jsonb),
    -- Por asesor (vendedor de SAP) y, para el mercado internacional, por país (territorio de SAP).
    'by_seller', coalesce((select jsonb_agg(jsonb_build_object('key', x.k, 'amount', x.amount, 'customers', x.customers,
                                             'prev', (select case when ctx.available then coalesce(x.ref_amount, 0) / ctx.months end from ctx))
                                           order by x.amount desc)
                           from (select f.seller as k, sum(f.amount) filter (where f.is_cur) as amount, sum(f.amount) filter (where f.is_ref) as ref_amount,
                                        count(distinct f.customer_root) filter (where f.is_cur) as customers
                                 from f group by 1 having count(*) filter (where f.is_cur) > 0) x), '[]'::jsonb),
    'by_country', coalesce((select jsonb_agg(jsonb_build_object('key', x.k, 'amount', x.amount, 'customers', x.customers,
                                              'prev', (select case when ctx.available then coalesce(x.ref_amount, 0) / ctx.months end from ctx))
                                            order by x.amount desc)
                            from (select f.territory as k, sum(f.amount) filter (where f.is_cur) as amount, sum(f.amount) filter (where f.is_ref) as ref_amount,
                                         count(distinct f.customer_root) filter (where f.is_cur) as customers
                                  from f where f.is_intl group by 1 having count(*) filter (where f.is_cur) > 0) x), '[]'::jsonb),
    'top', coalesce((select jsonb_agg(jsonb_build_object('key', t.key, 'amount', t.amount, 'branches', t.branches, 'names', to_jsonb(t.names), 'crm_name', t.crm_name,
                                                         'prev', (select case when ctx.available then coalesce(t.ref_amount, 0) / ctx.months end from ctx))
                                      order by t.amount desc) from top t), '[]'::jsonb),
    'loaded_at', (select max(loaded_at) from public.sap_sales_months)
  );
$$;

create or replace function public.forecast_real_breakdown(p_period_type text, p_period_start date, p_user uuid default null)
returns table (dimension text, key text, invoiced numeric, backlog numeric, opportunities numeric)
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
  if p_user is null and not public.sap_sales_sees_all() then
    return;
  end if;
  if p_user is not null and not public.can_see_goal(p_user) then
    return;
  end if;
  return query
  with mine as (select z.seller from public.sap_sellers z where z.user_id = p_user),
  x as (
    -- Facturado según el archivo de ventas.
    select 'i'::text as layer, s.amount, coalesce(s.zone, c.zone) as zone, coalesce(s.channel, c.channel) as channel, s.seller,
           coalesce(nullif(trim(s.territory), ''), c.territory) as territory, public.sap_is_international(coalesce(s.zone, c.zone), s.card_code) as intl,
           coalesce(s.subgroup, c.subgroup) as subgroup, s.segment
    from public.sap_sales s
    left join public.sap_customers c on c.card_code = s.card_code
    where s.sale_date between p_period_start and v_end
      and (p_user is null or s.seller in (select m.seller from mine m))
    union all
    -- Facturado después del archivo de ventas: facturas y notas crédito de SAP.
    select 'i', case when f.kind = 'credit' then -f.amount else f.amount end, coalesce(c.zone, h.zone), coalesce(c.channel, h.channel), f.seller,
           coalesce(c.territory, h.territory), public.sap_is_international(coalesce(c.zone, h.zone), f.card_code), c.subgroup, f.segment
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
           coalesce(c.territory, h.territory), public.sap_is_international(coalesce(c.zone, h.zone), b.card_code), c.subgroup, b.segment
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
           c.territory, public.sap_is_international(c.zone, a.sap_card_code), c.subgroup, null
    from public.opportunities op
    join public.opportunity_schedule() sc on sc.opportunity_id = op.id
    left join public.opportunity_credit cr on cr.opportunity_id = op.id and cr.user_id = p_user
    left join public.accounts a on a.id = op.account_id
    left join public.sap_customers c on c.card_code = a.sap_card_code
    where not op.is_closed and greatest(sc.forecast_date, v_today) between p_period_start and v_end
      and (p_user is null or cr.user_id is not null)
  )
  select d.dim, d.k,
         coalesce(sum(x.amount) filter (where x.layer = 'i'), 0),
         coalesce(sum(x.amount) filter (where x.layer = 'b'), 0),
         coalesce(sum(x.amount) filter (where x.layer = 'o'), 0)
  from x
  cross join lateral (values
    ('zone', coalesce(nullif(trim(x.zone), ''), 'Sin zona')),
    ('channel', coalesce(nullif(trim(x.channel), ''), 'Sin canal')),
    ('seller', coalesce(nullif(trim(x.seller), ''), 'Sin vendedor')),
    -- Los constructores del mercado nacional van por el segmento del pedido; los demás, por el subgrupo del cliente.
    ('group', case when x.channel = 'Canal Constructores' and not x.intl
                   then 'Constructores · ' || coalesce(nullif(trim(x.segment), ''), 'Sin segmento')
                   else coalesce(nullif(trim(x.subgroup), ''), 'Sin subgrupo') end),
    ('country', case when x.intl then coalesce(nullif(trim(x.territory), ''), 'Sin país') end)
  ) d(dim, k)
  where d.k is not null
  group by d.dim, d.k
  order by d.dim, sum(x.amount) desc;
end;
$$;
