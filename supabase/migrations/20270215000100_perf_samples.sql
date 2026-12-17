-- Firplak CRM · Medición de velocidad vista desde el dispositivo.
--
-- Hasta ahora solo se podía medir lo que tarda cada consulta en la base. Faltaba lo que de verdad espera la persona:
-- desde que toca hasta que llega la pantalla, con el tramo entre su celular y el servidor incluido. El navegador
-- mide cada carga y cada cambio de pantalla y lo deja aquí, sin datos del negocio: solo la ruta (con `[id]` en vez
-- del identificador), los milisegundos y si era celular. Nadie lo lee desde la app; se consulta por SQL al revisar
-- la velocidad. Las muestras de más de 30 días se borran solas al escribir.

create table public.perf_samples (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  user_id uuid references public.profiles (id) on delete set null,
  -- load: carga completa de la página · nav: cambio de pantalla que pidió datos · cache: cambio resuelto sin pedir nada.
  kind text not null check (kind in ('load', 'nav', 'cache')),
  route text not null,
  -- Lo que esperó la persona: del toque (o del inicio de la carga) a tener la pantalla completa.
  total_ms int not null,
  -- Del envío de la petición al primer byte de respuesta: red de ida y vuelta más el arranque del servidor.
  ttfb_ms int,
  -- Duración completa de la petición de datos.
  fetch_ms int,
  -- Lo que tardó la validación de la sesión en el servidor y los segundos que llevaba encendida esa instancia.
  proxy_ms int,
  warm_s int,
  mobile boolean,
  net text
);
create index perf_samples_created_at_idx on public.perf_samples (created_at);
alter table public.perf_samples enable row level security;
revoke all on public.perf_samples from public, anon, authenticated;
comment on table public.perf_samples is
  'Muestras de velocidad medidas en el navegador (ruta, milisegundos, celular o no). Solo las escribe perf_log; se leen por SQL. Se conservan 30 días.';

create function public.perf_log(p_rows jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    return;
  end if;
  insert into public.perf_samples (user_id, kind, route, total_ms, ttfb_ms, fetch_ms, proxy_ms, warm_s, mobile, net)
  select v_user, r.kind, left(r.route, 120), r.total_ms, r.ttfb_ms, r.fetch_ms, r.proxy_ms, r.warm_s, r.mobile, left(r.net, 12)
  from (select * from jsonb_to_recordset(p_rows) as x (kind text, route text, total_ms int, ttfb_ms int, fetch_ms int,
                                                       proxy_ms int, warm_s int, mobile boolean, net text) limit 20) r
  where r.kind in ('load', 'nav', 'cache') and r.route like '/%' and r.total_ms between 0 and 120000;
  delete from public.perf_samples s where s.created_at < now() - interval '30 days';
end;
$$;
revoke all on function public.perf_log(jsonb) from public, anon;
grant execute on function public.perf_log(jsonb) to authenticated;
comment on function public.perf_log(jsonb) is
  'Guarda hasta 20 muestras de velocidad del navegador de quien llama y borra las de más de 30 días.';
