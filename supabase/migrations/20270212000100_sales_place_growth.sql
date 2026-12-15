-- Crecimiento en las dos listas del mapa de «Ventas por país»: los principales clientes de un país y las familias de
-- productos de un país o una zona. Hasta ahora solo traían la venta del periodo (y de ahí la participación); ahora
-- traen también la venta del periodo de comparación, con la misma regla de los demás tableros
-- (`sap_sales_reference`: mismo periodo del año anterior, o promedio de los meses anteriores del año).
--   · `prev` / `prev_usd`: nulos si no hay periodo de comparación; 0 si lo hay y ahí no hubo venta (cliente o familia nueva).
--   · Siguen saliendo solo los clientes y familias con venta en el periodo.
-- Mismos permisos y misma selección de antes. `sap_sales_country_detail` cambia las columnas que devuelve, por eso se
-- quita y se vuelve a crear; las dos nuevas van al final, así que quien lea solo las anteriores sigue funcionando.

drop function if exists public.sap_sales_country_detail(text, date, date, uuid, jsonb, int);

create function public.sap_sales_country_detail(
  p_country text, p_from date, p_to date, p_owner uuid default null, p_filters jsonb default '{}'::jsonb, p_top int default 8)
returns table (key text, names text[], amount numeric, usd numeric, branches bigint, prev numeric, prev_usd numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with
  flt as materialized (
    select public.jsonb_texts(p_filters -> 'channels') as channels, public.jsonb_texts(p_filters -> 'zones') as zones,
           public.jsonb_texts(p_filters -> 'sellers') as sellers, public.jsonb_texts(p_filters -> 'families') as families,
           public.jsonb_texts(p_filters -> 'groups') as groups, public.jsonb_texts(p_filters -> 'months') as months
  ),
  ctx as materialized (
    select public.sap_sales_sees_all() as sees_all,
           coalesce((select array_agg(x.seller) from public.sap_sellers x where x.user_id is not null and public.can_access_owner(x.user_id)), '{}'::text[]) as mine,
           case when p_owner is null then null
                else coalesce((select array_agg(x.seller) from public.sap_sellers x where x.user_id = p_owner), '{}'::text[]) end as of_owner,
           r.mode, r.r_from, r.r_to, greatest(r.months, 1) as months, r.available, r.d_from, r.d_to
    from public.sap_sales_reference(p_from, p_to) r
  ),
  v as (
    select s.customer_root, s.customer_name, s.card_code, s.amount,
           s.amount / nullif(public.exchange_rate_on('USD', s.sale_date), 0) as usd,
           s.sale_date between p_from and p_to as is_cur,
           ctx.available and s.sale_date between ctx.r_from and ctx.r_to
             and (ctx.mode = 'year' or extract(day from s.sale_date) between ctx.d_from and ctx.d_to) as is_ref,
           (cardinality(flt.channels) = 0 or coalesce(s.channel, 'Sin canal') = any (flt.channels)) as m_ch,
           (cardinality(flt.zones) = 0 or coalesce(s.zone, 'Sin zona') = any (flt.zones)) as m_zo,
           (cardinality(flt.sellers) = 0 or coalesce(s.seller, 'Sin vendedor') = any (flt.sellers)) as m_se,
           (cardinality(flt.families) = 0 or coalesce(nullif(trim(s.family), ''), 'Sin familia') = any (flt.families)) as m_fa,
           (cardinality(flt.groups) = 0 or public.sap_sales_group_label(s.channel, s.zone, s.card_code, s.segment, s.subgroup) = any (flt.groups)) as m_gr,
           (cardinality(flt.months) = 0
              or (s.sale_date between p_from and p_to and to_char(s.sale_date, 'YYYY-MM') = any (flt.months))
              or (not (s.sale_date between p_from and p_to)
                  and (ctx.mode <> 'year' or to_char((s.sale_date + interval '1 year')::date, 'YYYY-MM') = any (flt.months)))) as m_mo
    from public.sap_sales s cross join ctx cross join flt
    where (s.sale_date between p_from and p_to or (ctx.available and s.sale_date between ctx.r_from and ctx.r_to))
      and public.sap_is_international(s.zone, s.card_code)
      and coalesce(nullif(trim(s.territory), ''), 'Sin país') = p_country
      and (ctx.of_owner is null or s.seller = any (ctx.of_owner))
      and (ctx.sees_all or s.seller = any (ctx.mine))
  )
  select v.customer_root, (array_agg(distinct v.customer_name) filter (where v.is_cur and v.customer_name is not null))[1:40],
         sum(v.amount) filter (where v.is_cur), sum(v.usd) filter (where v.is_cur), count(distinct v.card_code) filter (where v.is_cur),
         (select case when ctx.available then coalesce(sum(v.amount) filter (where v.is_ref), 0) / ctx.months end from ctx),
         (select case when ctx.available then coalesce(sum(v.usd) filter (where v.is_ref), 0) / ctx.months end from ctx)
  from v where (v.is_cur or v.is_ref) and v.m_mo and v.m_ch and v.m_zo and v.m_se and v.m_fa and v.m_gr
  group by v.customer_root
  having count(*) filter (where v.is_cur) > 0
  order by sum(v.amount) filter (where v.is_cur) desc
  limit greatest(1, least(coalesce(p_top, 8), 50));
$$;

revoke execute on function public.sap_sales_country_detail(text, date, date, uuid, jsonb, int) from public, anon;
grant execute on function public.sap_sales_country_detail(text, date, date, uuid, jsonb, int) to authenticated;

create or replace function public.sap_sales_place_profile(
  p_country text, p_zone text, p_from date, p_to date, p_owner uuid default null, p_filters jsonb default '{}'::jsonb)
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
           public.jsonb_texts(p_filters -> 'groups') as groups, public.jsonb_texts(p_filters -> 'months') as months
  ),
  ctx as materialized (
    select public.sap_sales_sees_all() as sees_all,
           coalesce((select array_agg(x.seller) from public.sap_sellers x where x.user_id is not null and public.can_access_owner(x.user_id)), '{}'::text[]) as mine,
           case when p_owner is null then null
                else coalesce((select array_agg(x.seller) from public.sap_sellers x where x.user_id = p_owner), '{}'::text[]) end as of_owner,
           date_trunc('month', p_to)::date as last_month,
           r.mode, r.r_from, r.r_to, greatest(r.months, 1) as months, r.available, r.d_from, r.d_to
    from public.sap_sales_reference(p_from, p_to) r
  ),
  v as (
    select s.sale_date, s.amount, s.sale_date between p_from and p_to as is_cur,
           ctx.available and s.sale_date between ctx.r_from and ctx.r_to
             and (ctx.mode = 'year' or extract(day from s.sale_date) between ctx.d_from and ctx.d_to) as is_ref,
           s.amount / nullif(public.exchange_rate_on('USD', s.sale_date), 0) as usd,
           coalesce(nullif(trim(s.family), ''), 'Sin familia') as family,
           (cardinality(flt.families) = 0 or coalesce(nullif(trim(s.family), ''), 'Sin familia') = any (flt.families)) as m_fa,
           -- Meses elegidos: las líneas del periodo, por su mes; las de la comparación con el año anterior, por el mismo
           -- mes un año después (igual que en los demás tableros).
           (cardinality(flt.months) = 0
              or (s.sale_date between p_from and p_to and to_char(s.sale_date, 'YYYY-MM') = any (flt.months))
              or (not (s.sale_date between p_from and p_to)
                  and (ctx.mode <> 'year' or to_char((s.sale_date + interval '1 year')::date, 'YYYY-MM') = any (flt.months)))) as m_mo
    from public.sap_sales s cross join ctx cross join flt
    where s.sale_date between least(p_from, (ctx.last_month - interval '23 months')::date, case when ctx.available then ctx.r_from else p_from end) and p_to
      and case when p_country is not null
            then public.sap_is_international(s.zone, s.card_code) and coalesce(nullif(trim(s.territory), ''), 'Sin país') = p_country
                 and (cardinality(flt.zones) = 0 or coalesce(s.zone, 'Sin zona') = any (flt.zones))
            else p_zone is not null and coalesce(s.zone, 'Sin zona') = p_zone end
      and (cardinality(flt.channels) = 0 or coalesce(s.channel, 'Sin canal') = any (flt.channels))
      and (cardinality(flt.sellers) = 0 or coalesce(s.seller, 'Sin vendedor') = any (flt.sellers))
      and (cardinality(flt.groups) = 0 or public.sap_sales_group_label(s.channel, s.zone, s.card_code, s.segment, s.subgroup) = any (flt.groups))
      and (ctx.of_owner is null or s.seller = any (ctx.of_owner))
      and (ctx.sees_all or s.seller = any (ctx.mine))
  ),
  fam as (
    select v.family as key, sum(v.amount) filter (where v.is_cur) as amount, sum(v.usd) filter (where v.is_cur) as usd,
           sum(v.amount) filter (where v.is_ref) as ref_amount, sum(v.usd) filter (where v.is_ref) as ref_usd
    from v where (v.is_cur or v.is_ref) and v.m_mo
    group by v.family
    having count(*) filter (where v.is_cur) > 0
  ),
  cur as (
    select date_trunc('month', v.sale_date)::date as m, sum(v.amount) as amount, sum(v.usd) as usd
    from v where v.m_fa group by 1
  ),
  old as (
    select (date_trunc('month', v.sale_date) + interval '1 year')::date as m, sum(v.amount) as amount, sum(v.usd) as usd
    from v where v.m_fa and v.sale_date <= (p_to - interval '1 year')::date group by 1
  ),
  mon as (
    select g.m::date as m, coalesce(cur.amount, 0) as amount, coalesce(cur.usd, 0) as usd, coalesce(old.amount, 0) as prev, coalesce(old.usd, 0) as prev_usd
    from ctx cross join lateral generate_series(ctx.last_month - interval '11 months', ctx.last_month, interval '1 month') as g(m)
    left join cur on cur.m = g.m::date
    left join old on old.m = g.m::date
  )
  select jsonb_build_object(
    'families', coalesce((select jsonb_agg(jsonb_build_object('key', fam.key, 'amount', fam.amount, 'usd', fam.usd,
        'prev', (select case when ctx.available then coalesce(fam.ref_amount, 0) / ctx.months end from ctx),
        'prev_usd', (select case when ctx.available then coalesce(fam.ref_usd, 0) / ctx.months end from ctx)) order by fam.amount desc, fam.key) from fam), '[]'::jsonb),
    'months', coalesce((select jsonb_agg(jsonb_build_object('month', to_char(mon.m, 'YYYY-MM'), 'amount', mon.amount, 'usd', mon.usd, 'prev', mon.prev, 'prev_usd', mon.prev_usd) order by mon.m) from mon), '[]'::jsonb));
$$;

revoke execute on function public.sap_sales_place_profile(text, text, date, date, uuid, jsonb) from public, anon;
grant execute on function public.sap_sales_place_profile(text, text, date, date, uuid, jsonb) to authenticated;
