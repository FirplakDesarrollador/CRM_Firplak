-- La fecha de cierre es cuándo se cierra el negocio; la facturación va por la entrega.
--   1. Campo nuevo en la oportunidad: «Entrega estimada».
--   2. El pronóstico ubica cada oportunidad así: primero las entregas de sus cotizaciones (como antes); lo que no
--      tenga fecha allí va por la «Entrega estimada»; sin ninguna de las dos, una oportunidad abierta no suma en
--      ningún periodo. La ganada sin fechas sigue cayendo en su fecha de cierre.
--   3. Lista de las oportunidades abiertas que quedan por fuera, para completarlas.

alter table public.opportunities add column estimated_delivery_date date;
comment on column public.opportunities.estimated_delivery_date is
  'Entrega estimada: ubica la oportunidad en el pronóstico de facturación cuando sus cotizaciones no traen fechas de entrega.';

create or replace function public.opportunity_schedule()
returns table (opportunity_id uuid, forecast_date date, share numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with base as (
    select o.id,
           coalesce(public.billing_date(o.estimated_delivery_date, a.billing_cutoff_day),
                    case when o.is_won then o.close_date end) as fallback
    from public.opportunities o
    left join public.accounts a on a.id = o.account_id
  ),
  lines as (
    select q.opportunity_id,
           coalesce(public.billing_date(coalesce(l.delivery_date, q.delivery_date), a.billing_cutoff_day), b.fallback) as d,
           l.line_total as total
    from public.quotes q
    join public.opportunities o on o.id = q.opportunity_id
    join base b on b.id = o.id
    join public.quote_line_items l on l.quote_id = q.id
    left join public.accounts a on a.id = q.account_id
    where l.line_total > 0 and q.currency = o.currency
      and case when o.is_won then q.status = 'Aceptada'
               when o.is_closed then false
               else public.quote_is_open_part(q.status) end
  ),
  by_date as (
    select l.opportunity_id, l.d, sum(l.total) as total, sum(sum(l.total)) over (partition by l.opportunity_id) as whole
    from lines l group by l.opportunity_id, l.d
  )
  select b.id, coalesce(d.d, b.fallback), coalesce(d.total / nullif(d.whole, 0), 1)
  from base b
  left join by_date d on d.opportunity_id = b.id
  where coalesce(d.d, b.fallback) is not null;
$$;

-- Oportunidades abiertas que no entran al pronóstico por no tener fecha de entrega. Misma visibilidad que el
-- resto del pronóstico: todo para quien ve todas las ventas, o lo de una persona para quien puede ver su meta.
create function public.forecast_undated_opportunities(p_user uuid default null)
returns table (opportunity_id uuid, name text, account_name text, owner_name text, stage_name text, amount numeric, close_date date)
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
  select o.id, o.name, a.name, nullif(p.full_name, ''), s.name,
         o.amount * coalesce(c.percent, 100) / 100, o.close_date
  from public.opportunities o
  left join public.opportunity_credit c on c.opportunity_id = o.id and c.user_id = p_user
  left join public.accounts a on a.id = o.account_id
  left join public.profiles p on p.id = o.owner_id
  left join public.pipeline_stages s on s.id = o.stage_id
  where not o.is_closed
    and (p_user is null or c.user_id is not null)
    and not exists (select 1 from public.opportunity_schedule() sc where sc.opportunity_id = o.id)
  order by 6 desc, o.name;
end;
$$;
revoke execute on function public.forecast_undated_opportunities(uuid) from public, anon;
grant execute on function public.forecast_undated_opportunities(uuid) to authenticated;
