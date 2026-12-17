-- Firplak CRM · El pronóstico ya calculado se guarda (aprobado por Luis el 2026-12-17).
-- `forecast_real_bundle` (la serie por día, la composición y la proyección de Pronóstico, de la tarjeta de meta de
-- Inicio y de la sala) se recalculaba completa en cada visita: cerca de 1,3 s en producción. Ahora la misma consulta
-- de la misma persona se responde con lo guardado, igual que los tableros de ventas (20270201000100).
--
-- Mostrar un pronóstico viejo es el riesgo, así que lo guardado se descarta:
--   · al instante, cuando cambia cualquier tabla de la que sale el cálculo (lista abajo, sacada de las funciones
--     que usa: ventas, pedidos y entregas de SAP, clientes de SAP, vendedores, cuentas, oportunidades, cotizaciones,
--     descartes, pausas y ajustes de fecha, y los permisos);
--   · a los 15 minutos, por si una dependencia nueva no quedara en la lista;
--   · al cambiar el día (hora de Bogotá), porque la proyección se reparte en los días hábiles que quedan.
-- Cada resultado es de quien lo pidió: nunca se entrega a otra persona.

-- ---------------------------------------------------------------------------
-- 1. El cálculo de siempre pasa a llamarse …_calc y deja de ser llamable desde la app
-- ---------------------------------------------------------------------------
alter function public.forecast_real_bundle(text, date, uuid, text, text, jsonb) rename to forecast_real_bundle_calc;
revoke execute on function public.forecast_real_bundle_calc(text, date, uuid, text, text, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Resultados guardados
-- ---------------------------------------------------------------------------
create table public.forecast_cache_version (
  id boolean primary key default true check (id),
  version bigint not null default 1
);
insert into public.forecast_cache_version (id) values (true);
create table public.forecast_cache (
  key text primary key,
  version bigint not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);
comment on table public.forecast_cache is 'Resultados ya calculados del pronóstico. Los lee y escribe solo el servidor de base de datos.';
alter table public.forecast_cache_version enable row level security;
alter table public.forecast_cache enable row level security;
revoke all on public.forecast_cache_version, public.forecast_cache from public, anon, authenticated;

-- «where true»: en producción la API rechaza un UPDATE sin WHERE dentro de una función (safeupdate).
create function public.forecast_cache_bump()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.forecast_cache_version set version = version + 1 where true;
  return null;
end;
$$;
revoke execute on function public.forecast_cache_bump() from public, anon, authenticated;

-- Toda tabla que leen forecast_real_rows, forecast_stat_rows y las funciones que usan. Cualquier cambio descarta lo
-- guardado: aquí se prefiere recalcular de más a mostrar una cifra vieja. (`opportunity_credit` es una vista: el aviso
-- va en sus tablas, `opportunities` y `opportunity_splits`.)
do $$
declare
  t text;
begin
  foreach t in array array[
    'sap_sales', 'sap_backlog', 'sap_backlog_state', 'sap_backlog_overrides', 'sap_customers', 'sap_sellers',
    'accounts', 'opportunities', 'opportunity_splits', 'quotes', 'quote_line_items',
    'forecast_stat_dismissals', 'forecast_stat_pauses', 'profiles', 'roles', 'permission_profiles']
  loop
    execute format('create trigger forecast_cache_bump after insert or update or delete or truncate on public.%I
                    for each statement execute function public.forecast_cache_bump()', t);
  end loop;
end;
$$;

-- Guarda un resultado y limpia lo que ya no sirve. Si no se puede escribir, no pasa nada: se devuelve lo calculado.
create function public.forecast_cache_put(p_key text, p_version bigint, p_result jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_result is null then return; end if;
  delete from public.forecast_cache c where c.version <> p_version or c.created_at < now() - interval '1 hour';
  insert into public.forecast_cache (key, version, result) values (p_key, p_version, p_result)
  on conflict (key) do update set version = excluded.version, result = excluded.result, created_at = now();
exception when others then
  null;
end;
$$;
revoke execute on function public.forecast_cache_put(text, bigint, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. La función de siempre, ahora con lo guardado
-- ---------------------------------------------------------------------------
create function public.forecast_real_bundle(p_period_type text, p_period_start date, p_user uuid default null,
                                            p_market text default null, p_channel text default null, p_filters jsonb default null)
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
  -- Sin sesión no se guarda ni se lee nada guardado.
  if auth.uid() is null then
    return public.forecast_real_bundle_calc(p_period_type, p_period_start, p_user, p_market, p_channel, p_filters);
  end if;
  select v.version into v_version from public.forecast_cache_version v;
  v_key := md5(jsonb_build_array('bundle', auth.uid(), p_period_type, p_period_start, p_user, p_market, p_channel,
                                 coalesce(p_filters, 'null'::jsonb), (now() at time zone 'America/Bogota')::date)::text);
  select c.result into v_result from public.forecast_cache c
  where c.key = v_key and c.version = v_version and c.created_at > now() - interval '15 minutes';
  if found then return v_result; end if;
  v_result := public.forecast_real_bundle_calc(p_period_type, p_period_start, p_user, p_market, p_channel, p_filters);
  perform public.forecast_cache_put(v_key, v_version, v_result);
  return v_result;
end;
$$;
comment on function public.forecast_real_bundle(text, date, uuid, text, text, jsonb) is
  'Pronóstico del periodo. Devuelve el resultado guardado de quien consulta si los datos no han cambiado; si no, lo calcula (`forecast_real_bundle_calc`) y lo guarda.';
revoke execute on function public.forecast_real_bundle(text, date, uuid, text, text, jsonb) from public, anon;
grant execute on function public.forecast_real_bundle(text, date, uuid, text, text, jsonb) to authenticated;
