-- Un embudo no se queda sin etapa de tipo Ganada, y una oportunidad con cotización aceptada no pierde su valor.
--
-- Caso real (23 dic 2026): en un embudo, la etapa «Ganada» estaba configurada como abierta. Al aceptar la única
-- cotización de una oportunidad, el CRM no tuvo dónde cerrarla: quedó abierta y su valor pasó a cero, porque el valor
-- de una oportunidad abierta es la suma de sus cotizaciones abiertas y la aceptada ya no lo era.
--   · Configuración ya no deja cambiar de tipo ni borrar la última etapa Ganada de un embudo.
--   · Una oportunidad abierta sin cotizaciones abiertas pero con aceptadas vale lo aceptado (lo que está por cerrar).
--   · Al pasar una oportunidad a Ganada moviendo la etapa, su valor se recalcula con sus cotizaciones aceptadas.

create function public.pipeline_keeps_won_stage()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.category <> 'won' or (tg_op = 'UPDATE' and new.category = 'won' and new.pipeline_id = old.pipeline_id) then
    return coalesce(new, old);
  end if;
  -- Al borrar el embudo entero sus etapas se van con él: ahí no hay nada que cuidar.
  if exists (select 1 from public.pipelines p where p.id = old.pipeline_id)
     and not exists (select 1 from public.pipeline_stages s where s.pipeline_id = old.pipeline_id and s.category = 'won' and s.id <> old.id) then
    raise exception 'El pipeline «%» se quedaría sin etapa de tipo Ganada: las cotizaciones aceptadas no tendrían dónde cerrar la oportunidad. Crea primero otra etapa de tipo Ganada.',
      (select p.name from public.pipelines p where p.id = old.pipeline_id) using errcode = '23514';
  end if;
  return coalesce(new, old);
end;
$$;
revoke execute on function public.pipeline_keeps_won_stage() from public, anon, authenticated;
create trigger pipeline_stages_keep_won before update of category, pipeline_id or delete on public.pipeline_stages
  for each row execute function public.pipeline_keeps_won_stage();

create or replace function public.opportunity_parts_value(p_opp uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_opp record;
  v_n int;
  v_open int;
  v_sum numeric;
  v_accepted numeric;
begin
  select o.id, o.currency, o.is_closed, o.is_won into v_opp from public.opportunities o where o.id = p_opp;
  if not found or (v_opp.is_closed and not v_opp.is_won) then
    return;  -- Perdida: conserva el valor con el que se perdió.
  end if;
  -- Cuentan las cotizaciones de su moneda con contenido (un borrador vacío no borra el valor escrito a mano).
  select count(*),
         count(*) filter (where public.quote_is_open_part(q.status)),
         coalesce(sum(q.net_total) filter (where public.quote_is_open_part(q.status)), 0),
         sum(q.net_total) filter (where q.status = 'Aceptada')
    into v_n, v_open, v_sum, v_accepted
  from public.quotes q
  where q.opportunity_id = p_opp and q.currency = v_opp.currency
    and not (q.status = 'Borrador' and q.net_total = 0);
  if v_opp.is_won then
    -- Ganada: vale lo aceptado. Sin ninguna aceptada, conserva el valor escrito.
    if v_accepted is null then
      return;
    end if;
    v_sum := v_accepted;
  elsif v_n = 0 then
    return;
  elsif v_open = 0 and v_accepted is not null then
    -- Abierta, sin partes abiertas y con aceptadas (no se pudo cerrar sola): vale lo aceptado, no cero.
    v_sum := v_accepted;
  end if;
  if v_opp.currency = 'COP' then
    update public.opportunities set amount = v_sum where id = p_opp and amount is distinct from v_sum;
  else
    update public.opportunities set foreign_amount = v_sum where id = p_opp and foreign_amount is distinct from v_sum;
  end if;
end;
$$;
revoke execute on function public.opportunity_parts_value(uuid) from public, anon, authenticated;

-- Ganada moviendo la etapa: su valor es el de sus cotizaciones aceptadas.
create function public.opportunity_won_takes_parts_value()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.is_won and not old.is_won then
    perform public.opportunity_parts_value(new.id);
  end if;
  return null;
end;
$$;
revoke execute on function public.opportunity_won_takes_parts_value() from public, anon, authenticated;
create trigger opportunities_won_takes_parts_value after update of stage_id on public.opportunities
  for each row execute function public.opportunity_won_takes_parts_value();
