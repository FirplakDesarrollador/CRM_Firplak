-- Pronóstico: filtros de mercado y canal en la composición, el corte de cada canal por mercado, y la lista de
-- clientes del exterior que quedaron fuera del análisis por frecuencia.

-- La composición acepta un mercado ('nacional' o 'internacional') y un canal, y gana el corte «canal y mercado»
-- (clave «Canal|Mercado»): con él cada canal se abre en lo nacional y lo internacional.
drop function public.forecast_real_breakdown(text, date, uuid);
create function public.forecast_real_breakdown(p_period_type text, p_period_start date, p_user uuid default null,
                                               p_market text default null, p_channel text default null)
returns table (dimension text, key text, invoiced numeric, backlog numeric, opportunities numeric, projected numeric)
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
         coalesce(sum(x.amount) filter (where x.layer = 'o'), 0),
         coalesce(sum(x.amount) filter (where x.layer = 'p'), 0)
  from public.forecast_all_rows(p_period_type, p_period_start, p_user) x
  cross join lateral (values
    ('zone', coalesce(nullif(trim(x.zone), ''), 'Sin zona')),
    ('channel', coalesce(nullif(trim(x.channel), ''), 'Sin canal')),
    ('channel_market', coalesce(nullif(trim(x.channel), ''), 'Sin canal') || '|' || case when x.intl then 'Internacional' else 'Nacional' end),
    ('seller', coalesce(nullif(trim(x.seller), ''), 'Sin vendedor')),
    -- Los constructores del mercado nacional van por el segmento del pedido o de la venta; los demás, por el subgrupo
    -- del cliente. Las oportunidades del CRM no tienen pedido todavía: van por el subgrupo de su cliente.
    ('group', case when x.layer <> 'o' and x.channel = 'Canal Constructores' and not x.intl
                   then 'Constructores · ' || coalesce(nullif(trim(x.segment), ''), 'Sin segmento')
                   else coalesce(nullif(trim(x.subgroup), ''), 'Sin subgrupo') end),
    ('country', case when x.intl then coalesce(nullif(trim(x.territory), ''), 'Sin país') end)
  ) d(dim, k)
  where d.k is not null
    and (p_market is null or x.intl = (p_market = 'internacional'))
    and (p_channel is null or coalesce(nullif(trim(x.channel), ''), 'Sin canal') = p_channel)
  group by d.dim, d.k
  order by d.dim, sum(x.amount) desc;
end;
$$;
revoke execute on function public.forecast_real_breakdown(text, date, uuid, text, text) from public, anon;
grant execute on function public.forecast_real_breakdown(text, date, uuid, text, text) to authenticated;

drop function public.forecast_real_breakdown_customers(text, date, text, text, uuid, int);
create function public.forecast_real_breakdown_customers(
  p_period_type text, p_period_start date, p_dimension text, p_key text, p_user uuid default null, p_top int default 25,
  p_market text default null, p_channel text default null)
returns table (key text, name text, invoiced numeric, backlog numeric, opportunities numeric, projected numeric)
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
         -- El nombre de la proyección es el del cliente (o el de la bolsa): va primero si existe.
         coalesce((array_agg(x.customer_name order by (x.layer = 'p') desc, x.amount desc) filter (where x.customer_name is not null))[1], 'Sin cliente'),
         coalesce(sum(x.amount) filter (where x.layer = 'i'), 0),
         coalesce(sum(x.amount) filter (where x.layer = 'b'), 0),
         coalesce(sum(x.amount) filter (where x.layer = 'o'), 0),
         coalesce(sum(x.amount) filter (where x.layer = 'p'), 0)
  from public.forecast_all_rows(p_period_type, p_period_start, p_user) x
  cross join lateral (values
    ('zone', coalesce(nullif(trim(x.zone), ''), 'Sin zona')),
    ('channel', coalesce(nullif(trim(x.channel), ''), 'Sin canal')),
    ('seller', coalesce(nullif(trim(x.seller), ''), 'Sin vendedor')),
    ('group', case when x.layer <> 'o' and x.channel = 'Canal Constructores' and not x.intl
                   then 'Constructores · ' || coalesce(nullif(trim(x.segment), ''), 'Sin segmento')
                   else coalesce(nullif(trim(x.subgroup), ''), 'Sin subgrupo') end),
    ('country', case when x.intl then coalesce(nullif(trim(x.territory), ''), 'Sin país') end)
  ) d(dim, k)
  where d.dim = p_dimension and d.k = p_key
    and (p_market is null or x.intl = (p_market = 'internacional'))
    and (p_channel is null or coalesce(nullif(trim(x.channel), ''), 'Sin canal') = p_channel)
  group by 1
  order by sum(x.amount) desc
  limit greatest(1, least(coalesce(p_top, 25), 200));
end;
$$;
revoke execute on function public.forecast_real_breakdown_customers(text, date, text, text, uuid, int, text, text) from public, anon;
grant execute on function public.forecast_real_breakdown_customers(text, date, text, text, uuid, int, text, text) to authenticated;

-- «Fuera del análisis»: distribuidores del exterior con historia de ventas que no se proyectan uno por uno, porque
-- en los últimos 12 meses completos tienen una sola compra o ninguna. Motivo: 'inactive' (sin compras en 12 meses:
-- su frecuencia es mayor a un año o dejó de comprar), 'single' (una sola compra en 12 meses, cliente de antes) o
-- 'new' (su primera compra está dentro de los 12 meses). Misma visibilidad que «Clientes por pedir».
create function public.forecast_outside_customers(p_user uuid default null)
returns table (unit_key text, name text, country text, seller text, reason text, first_month date, last_month date,
               months_since int, purchase_months int, sales_12 numeric, sales_total numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'America/Bogota')::date;
  v_sales_until date := (select max(s.sale_date) from public.sap_sales s);
  v_ref date;
  v_from date;
begin
  if p_user is null and not public.sap_sales_sees_all() then
    return;
  end if;
  if p_user is not null and not public.can_see_goal(p_user) then
    return;
  end if;
  if v_sales_until is null then
    return;
  end if;
  v_ref := date_trunc('month', least(v_today, v_sales_until + 4))::date;
  v_from := (v_ref - interval '12 months')::date;
  return query
  with hist as (
    select public.sap_customer_root(s.card_code) as root, date_trunc('month', s.sale_date)::date as m, s.amount as a,
           s.customer_name as nm, s.seller as se, coalesce(nullif(trim(s.territory), ''), c.territory) as te, s.sale_date as d
    from public.sap_sales s
    left join public.sap_customers c on c.card_code = s.card_code
    where s.sale_date < v_ref
      and coalesce(s.channel, c.channel) = 'Canal Distribución'
      and public.sap_is_international(coalesce(s.zone, c.zone), s.card_code)
  ),
  bm as (select h.root, h.m, sum(h.a) as a from hist h where h.root is not null group by h.root, h.m),
  st as (
    select b.root, min(b.m) filter (where b.a > 0) as fm, max(b.m) filter (where b.a > 0) as lm,
           (count(*) filter (where b.a > 0))::int as np, (count(*) filter (where b.a > 0 and b.m >= v_from))::int as n12,
           coalesce(sum(b.a) filter (where b.m >= v_from), 0) as s12, sum(b.a) as tot
    from bm b group by b.root
  ),
  who as (
    select distinct on (h.root) h.root, h.se, h.te, h.nm
    from hist h where h.root is not null
    order by h.root, h.d desc
  )
  select s.root,
         coalesce((select nullif(trim(sc.name), '') from public.sap_customers sc where sc.card_code = s.root), w.nm, s.root),
         w.te, w.se,
         case when s.n12 = 0 then 'inactive' when s.fm >= v_from then 'new' else 'single' end,
         s.fm, s.lm,
         (extract(year from age(v_ref, s.lm)) * 12 + extract(month from age(v_ref, s.lm)))::int,
         s.np, s.s12, s.tot
  from st s
  join who w on w.root = s.root
  where s.lm is not null
    and s.root not in (select p.unit_key from public.forecast_stat_intl_plan() p where p.kind <> 'pool')
    and (p_user is null or w.se in (select z.seller from public.sap_sellers z where z.user_id = p_user))
  order by case when s.n12 = 0 then 1 when s.fm >= v_from then 3 else 2 end, s.tot desc;
end;
$$;
revoke execute on function public.forecast_outside_customers(uuid) from public, anon;
grant execute on function public.forecast_outside_customers(uuid) to authenticated;
