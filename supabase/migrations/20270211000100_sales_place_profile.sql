-- Ficha de un país (mercado internacional) o de una zona (mercado nacional) para el mapa de «Ventas por país»:
-- el ranking de familias de productos del periodo y la venta mes a mes de los últimos 12 meses frente a los mismos
-- meses del año anterior. Respeta la selección de los demás tableros y lo que cada persona puede ver, igual que
-- `sap_sales_country_detail`.
--   · `families`: del periodo (`p_from`…`p_to`), con el filtro de meses; no se filtra por familia (es su propio tablero).
--   · `months`: los 12 meses que terminan en el de `p_to`, sin el filtro de meses. El año anterior llega hasta el
--     mismo día del año pasado, para que el mes en curso se compare con lo que iba a esa fecha.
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
           date_trunc('month', p_to)::date as last_month
  ),
  v as (
    select s.sale_date, s.amount,
           s.amount / nullif(public.exchange_rate_on('USD', s.sale_date), 0) as usd,
           coalesce(nullif(trim(s.family), ''), 'Sin familia') as family,
           (cardinality(flt.families) = 0 or coalesce(nullif(trim(s.family), ''), 'Sin familia') = any (flt.families)) as m_fa,
           (cardinality(flt.months) = 0 or to_char(s.sale_date, 'YYYY-MM') = any (flt.months)) as m_mo
    from public.sap_sales s cross join ctx cross join flt
    where s.sale_date between least(p_from, (ctx.last_month - interval '23 months')::date) and p_to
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
    select v.family as key, sum(v.amount) as amount, sum(v.usd) as usd
    from v where v.sale_date between p_from and p_to and v.m_mo
    group by v.family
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
    'families', coalesce((select jsonb_agg(jsonb_build_object('key', fam.key, 'amount', fam.amount, 'usd', fam.usd) order by fam.amount desc, fam.key) from fam), '[]'::jsonb),
    'months', coalesce((select jsonb_agg(jsonb_build_object('month', to_char(mon.m, 'YYYY-MM'), 'amount', mon.amount, 'usd', mon.usd, 'prev', mon.prev, 'prev_usd', mon.prev_usd) order by mon.m) from mon), '[]'::jsonb));
$$;

revoke execute on function public.sap_sales_place_profile(text, text, date, date, uuid, jsonb) from public, anon;
grant execute on function public.sap_sales_place_profile(text, text, date, date, uuid, jsonb) to authenticated;
