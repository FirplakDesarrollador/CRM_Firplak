-- La aprobación de una cotización vale mientras el descuento no suba por encima del aprobado (decisión de Luis, 2026-12-02).
--
-- Caso: la cotización ya está aprobada y partida en entregas, y el asesor mueve cantidades entre entregas línea por
-- línea. Con descuentos distintos por producto, cada cambio mueve el descuento promedio de la cotización y la regla lo
-- tomaba como un cambio de descuento: reabría la cotización y pedía la aprobación otra vez.
--
-- Regla nueva: al conceder la aprobación se guarda el descuento promedio aprobado. Mientras el descuento de la
-- cotización sea igual o menor, la aprobación sigue vigente y el cambio pasa sin reabrir. Si sube por encima (o cambia
-- otro dato que revise un proceso de aprobación), aplica lo de siempre: se rechaza el cambio en una cotización
-- aprobada, presentada o aceptada, y la aprobación deja de valer.

alter table public.quotes add column approved_discount_percent numeric(6, 2);
comment on column public.quotes.approved_discount_percent is
  'Descuento promedio (%) con el que se concedió la aprobación vigente. Mientras el descuento no lo supere, la aprobación sigue valiendo. Lo pone el flujo de aprobación.';

-- Las cotizaciones que ya tienen una aprobación vigente quedan con su descuento actual como el aprobado. Sin disparar
-- las reglas de edición: no es un cambio del asesor.
alter table public.quotes disable trigger user;
update public.quotes q set approved_discount_percent = q.discount_percent
where exists (
  select 1 from public.approval_requests r
  where r.object = 'quotes' and r.record_id = q.id and r.status = 'approved'
    and r.decided_at >= coalesce(q.approval_basis_at, '-infinity'::timestamptz));
alter table public.quotes enable trigger user;

-- Al conceder (o heredar) una aprobación, la cotización guarda el descuento que se aprobó.
create function public.remember_approved_discount()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prev text := current_setting('firplak.approval_engine', true);
begin
  if new.object = 'quotes' and new.status = 'approved' and (tg_op = 'INSERT' or old.status is distinct from 'approved') then
    perform set_config('firplak.approval_engine', 'on', true);
    update public.quotes q set approved_discount_percent = q.discount_percent
      where q.id = new.record_id and q.approved_discount_percent is distinct from q.discount_percent;
    perform set_config('firplak.approval_engine', coalesce(v_prev, ''), true);
  end if;
  return new;
end;
$$;
revoke execute on function public.remember_approved_discount() from public, anon, authenticated;
create trigger approval_requests_approved_discount after insert or update of status on public.approval_requests
  for each row execute function public.remember_approved_discount();

create or replace function public.enforce_quote_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
  v_new jsonb;
  v_old jsonb;
  v_fields text[];
  v_changed boolean;
  v_pct numeric;
  v_needs uuid[];
  v_names text;
begin
  if auth.uid() is null or current_setting('firplak.approval_engine', true) = 'on' then
    return new;
  end if;
  -- El descuento aprobado solo lo pone el flujo de aprobación.
  new.approved_discount_percent := old.approved_discount_percent;

  -- discount_percent es una columna calculada: en este punto aún no tiene el valor nuevo.
  v_pct := case when new.subtotal > 0 then round(new.discount_total * 100 / new.subtotal, 2) else 0 end;
  v_new := to_jsonb(new) || jsonb_build_object('discount_percent', v_pct);
  v_old := to_jsonb(old);

  -- Datos que revisan los procesos activos de cotizaciones (sin el estado).
  select coalesce(array_agg(distinct c ->> 'field'), '{}') into v_fields
  from public.approval_processes p, jsonb_array_elements(public.conditions_without_status(p.conditions)) c
  where p.object = 'quotes' and p.is_active;

  -- Un descuento igual o menor que el aprobado no es un cambio de lo aprobado (un centésimo de margen por redondeo).
  select exists (
    select 1 from unnest(v_fields) f
    where (case when left(f, 3) = 'cf.' then v_new -> 'custom_fields' -> substr(f, 4) else v_new -> f end)
          is distinct from (case when left(f, 3) = 'cf.' then v_old -> 'custom_fields' -> substr(f, 4) else v_old -> f end)
      and not (f = 'discount_percent' and new.approved_discount_percent is not null and v_pct <= new.approved_discount_percent + 0.01))
    into v_changed;
  if v_changed then
    new.approval_basis_at := now();
    new.approved_discount_percent := null;
  end if;

  -- Procesos que esta cotización requiere con sus datos nuevos.
  select array_agg(p.id), string_agg(p.name, ', ' order by p.sort_order) into v_needs, v_names
  from public.approval_processes p
  where p.object = 'quotes' and p.is_active and public.conditions_match(v_new, public.conditions_without_status(p.conditions));

  if v_needs is null or new.status not in ('En revisión', 'Aprobada', 'Presentada', 'Aceptada') then
    return new;
  end if;
  if new.status is not distinct from old.status and not v_changed then
    return new;
  end if;

  if v_changed then
    raise exception 'Esta cotización requiere aprobación (%). Para cambiar el descuento o los precios, pásala a Borrador y envíala de nuevo a aprobación.', v_names
      using errcode = 'P0001';
  end if;
  if new.status in ('En revisión', 'Aprobada') then
    raise exception 'Esta cotización requiere aprobación (%): usa «Enviar a aprobación»; el estado «%» lo pone el flujo de aprobación.', v_names, new.status
      using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from public.approval_requests r
    where r.object = 'quotes' and r.record_id = new.id and r.status = 'approved' and r.process_id = any (v_needs)
      and r.decided_at >= coalesce(new.approval_basis_at, '-infinity'::timestamptz)
  ) then
    raise exception 'Esta cotización requiere aprobación (%) antes de pasarla a «%»: pásala a Borrador y usa «Enviar a aprobación».', v_names, new.status
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function public.enforce_quote_approval() from public, anon, authenticated;
