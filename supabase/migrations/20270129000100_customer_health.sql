-- Sala de mando (Indicadores): «Salud de la base de clientes», por la frecuencia de compra de cada cliente
-- (regla aprobada por Luis el 2026-12-04; la misma idea de «Clientes por pedir», ahora para todos los canales y
-- los dos mercados: el nacional compra casi cada mes y el exterior por ciclos, así que cada cliente se mide contra
-- su propio ritmo y no contra un número fijo de días).
--
-- Se miran los últimos 12 meses completos de cada cliente (por raíz), con lo que la persona puede ver:
--   · «Mes de compra»: un mes con venta de al menos el 30 % de su mes promedio con venta (las facturas pequeñas que
--     quedan de un pedido grande no cuentan como otro pedido).
--   · Frecuencia: cada mes si tiene 8 o más meses de compra; si tiene de 2 a 7, cada `12 / meses de compra` meses
--     (mínimo 2). Es la misma frecuencia de la proyección.
--   · Al día: desde su último mes de compra no ha pasado más de una vez su frecuencia. Una compra del mes en curso
--     que llegue al 30 % de su compra usual lo pone al día.
--   · En riesgo: ya se le pasó una compra (más de una vez su frecuencia y hasta dos).
--   · Inactivo: se le pasaron dos o más (más de dos veces su frecuencia) pero compró en los últimos 12 meses.
--   · Perdido: compraba (2 o más meses con venta en los 12 meses anteriores) y lleva 12 meses sin comprar.
--   · Ocasional: un solo mes de compra o ninguno en los 12 meses; no tiene ritmo que medir (ahí están los
--     consumidores finales y los clientes nuevos). Se cuentan aparte y no entran en la lista.
-- Respeta la selección de los tableros (menos la de meses, que aquí no aplica) y el mercado.

create function public.sap_customer_health(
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
  bm as (
    select s.customer_root as root, date_trunc('month', s.sale_date)::date as m, sum(s.amount) as a,
           (array_agg(s.customer_name order by s.amount desc) filter (where s.customer_name is not null))[1] as nm
    from public.sap_sales s cross join ctx cross join flt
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
    select s.root, s.nm, s.s12, s.sprev, s.nprev, s.cur, coalesce(a.n, 0) as n,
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
    select r.*, case when r.status = 'lost' then r.sprev else r.s12 end as amount from r where r.status is not null
  )
  select jsonb_build_object(
    'ref', (select to_char(ctx.ref, 'YYYY-MM') from ctx),
    'groups', coalesce((select jsonb_agg(jsonb_build_object('key', g.status, 'customers', g.customers, 'amount', g.amount))
                        from (select k.status, count(*) as customers, sum(k.amount) as amount from k group by 1) g), '[]'::jsonb),
    'list', coalesce((select jsonb_agg(jsonb_build_object('key', t.root, 'name', t.nm, 'status', t.status, 'interval', t.iv,
                                                           'last', to_char(t.lm, 'YYYY-MM'), 'gap', t.gap, 'amount', t.amount)
                                        order by t.amount desc)
                      from (select * from k where k.status in ('risk', 'inactive', 'lost') and k.amount > 0
                            order by k.amount desc limit greatest(1, least(coalesce(p_top, 12), 100))) t), '[]'::jsonb)
  );
$$;
revoke execute on function public.sap_customer_health(uuid, text, jsonb, int, date) from public, anon;
grant execute on function public.sap_customer_health(uuid, text, jsonb, int, date) to authenticated;
