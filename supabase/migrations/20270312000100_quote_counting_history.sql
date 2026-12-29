-- Quién cambió qué cotizaciones cuentan en la oportunidad, y cuándo (pedido de Luis, 29 dic 2026).
--
-- Cambiar las marcas mueve el valor de la oportunidad y el pronóstico, y hasta hoy no dejaba rastro: el historial
-- mostraba el valor nuevo, no qué cotizaciones se marcaron ni que el cambio venía de ahí. Ahora cada vez que el asesor
-- marca (en la pestaña «Cotizaciones» o respondiendo «se suma / reemplaza / es una alternativa») queda una fila en el
-- historial de cambios de la oportunidad: campo «Cotizaciones que cuentan», antes y después, usuario y hora.
-- Se registra también cuando el asesor confirma las que ya contaban por la regla automática (antes = después).
-- Los cambios que no son una marca (una cotización que se cierra, la regla de la menor) no se registran aquí.

-- Las que cuentan hoy (texto para el historial) y la firma de las respuestas del asesor.
create function public.opportunity_counting_state(p_opp uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select array[
    coalesce(string_agg(coalesce(q.quote_number, q.name), ', ' order by q.quote_number, q.name) filter (where coalesce(c.counts, true)), ''),
    coalesce(string_agg(q.id::text || ':' || coalesce(c.choice::text, '?'), ',' order by q.id), '')]
  from public.quotes q
  join public.opportunities o on o.id = q.opportunity_id
  left join public.quote_counting c on c.quote_id = q.id
  where q.opportunity_id = p_opp and q.currency = o.currency
    and public.quote_is_open_part(q.status) and not (q.status = 'Borrador' and q.net_total = 0);
$$;
revoke execute on function public.opportunity_counting_state(uuid) from public, anon, authenticated;

create function public.opportunity_counting_log(p_opp uuid, p_before text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_after text[] := public.opportunity_counting_state(p_opp);
begin
  if p_opp is not null and v_after is distinct from p_before then
    insert into public.field_history (object, record_id, field, old_value, new_value, changed_by)
    values ('opportunities', p_opp, 'quotes_counting', nullif(p_before[1], ''), nullif(v_after[1], ''), auth.uid());
  end if;
end;
$$;
revoke execute on function public.opportunity_counting_log(uuid, text[]) from public, anon, authenticated;

-- Las dos funciones con las que el asesor marca pasan a ser internas; las públicas las envuelven y dejan el registro.
alter function public.opportunity_mark_quotes(uuid, uuid[]) rename to opportunity_mark_quotes_apply;
revoke execute on function public.opportunity_mark_quotes_apply(uuid, uuid[]) from public, anon, authenticated;
alter function public.quote_set_part_role(uuid, text) rename to quote_set_part_role_apply;
revoke execute on function public.quote_set_part_role_apply(uuid, text) from public, anon, authenticated;

create function public.opportunity_mark_quotes(p_opp uuid, p_quotes uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before text[] := public.opportunity_counting_state(p_opp);
begin
  perform public.opportunity_mark_quotes_apply(p_opp, p_quotes);
  perform public.opportunity_counting_log(p_opp, v_before);
end;
$$;
revoke all on function public.opportunity_mark_quotes(uuid, uuid[]) from public, anon;
grant execute on function public.opportunity_mark_quotes(uuid, uuid[]) to authenticated;

create function public.quote_set_part_role(p_quote uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_opp uuid;
  v_before text[];
begin
  select q.opportunity_id into v_opp from public.quotes q where q.id = p_quote;
  v_before := public.opportunity_counting_state(v_opp);
  perform public.quote_set_part_role_apply(p_quote, p_role);
  perform public.opportunity_counting_log(v_opp, v_before);
end;
$$;
revoke all on function public.quote_set_part_role(uuid, text) from public, anon;
grant execute on function public.quote_set_part_role(uuid, text) to authenticated;
