-- Al pronóstico de ventas solo suman las oportunidades abiertas cuya etapa tiene probabilidad mayor a 30 % (Luis).
-- La probabilidad es la de la etapa (Configuración → Embudos), no la que se escriba en la oportunidad.
-- Las demás se listan aparte como «En etapa temprana».

create function public.forecast_min_probability()
returns int
language sql
immutable
set search_path = ''
as $$ select 30 $$;
revoke execute on function public.forecast_min_probability() from public, anon;
grant execute on function public.forecast_min_probability() to authenticated;

-- Las funciones del pronóstico real que suman oportunidades abiertas (forecast_real_rows y las que conservan su
-- propia copia de esa capa) se reescriben tal como están hoy, agregando solo la condición de la etapa.
do $do$
declare
  r record;
  v_n int := 0;
  v_rows boolean := false;
  v_old text := 'where not op.is_closed and greatest(sc.forecast_date, v_today)';
  v_new text := 'where not op.is_closed'
    || ' and (select st.probability from public.pipeline_stages st where st.id = op.stage_id) > public.forecast_min_probability()'
    || ' and greatest(sc.forecast_date, v_today)';
begin
  for r in
    select p.oid, p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'public' and position(v_old in p.prosrc) > 0
  loop
    execute replace(pg_get_functiondef(r.oid), v_old, v_new);
    v_n := v_n + 1;
    v_rows := v_rows or r.proname = 'forecast_real_rows';
  end loop;
  if not v_rows then
    raise exception 'forecast_real_rows no tiene la condición esperada: revisar la migración';
  end if;
  raise notice 'Funciones del pronóstico ajustadas: %', v_n;
end
$do$;

-- Oportunidades abiertas que caen en el periodo pero no suman por estar en una etapa temprana.
create function public.forecast_early_opportunities(p_period_type text, p_period_start date, p_user uuid default null)
returns table (opportunity_id uuid, name text, account_name text, owner_name text, stage_name text, probability int, amount numeric, forecast_date date)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'America/Bogota')::date;
  v_end date := public.goal_period_end(p_period_type, p_period_start);
begin
  if p_user is null and not public.sap_sales_sees_all() then
    return;
  end if;
  if p_user is not null and not public.can_see_goal(p_user) then
    return;
  end if;
  return query
  select o.id, o.name, max(a.name), max(nullif(p.full_name, '')), max(s.name), max(s.probability)::int,
         sum(o.amount * sc.share * coalesce(c.percent, 100) / 100), min(greatest(sc.forecast_date, v_today))
  from public.opportunities o
  join public.opportunity_schedule() sc on sc.opportunity_id = o.id
  join public.pipeline_stages s on s.id = o.stage_id
  left join public.opportunity_credit c on c.opportunity_id = o.id and c.user_id = p_user
  left join public.accounts a on a.id = o.account_id
  left join public.profiles p on p.id = o.owner_id
  where not o.is_closed
    and s.probability <= public.forecast_min_probability()
    and greatest(sc.forecast_date, v_today) between p_period_start and v_end
    and (p_user is null or c.user_id is not null)
  group by o.id, o.name
  order by 7 desc, o.name;
end;
$$;
revoke execute on function public.forecast_early_opportunities(text, date, uuid) from public, anon;
grant execute on function public.forecast_early_opportunities(text, date, uuid) to authenticated;

-- Cambiar la probabilidad de una etapa cambia lo que suma: lo guardado del pronóstico se descarta.
create trigger forecast_cache_bump after insert or update or delete or truncate on public.pipeline_stages
  for each statement execute function public.forecast_cache_bump();
update public.forecast_cache_version set version = version + 1 where true;
