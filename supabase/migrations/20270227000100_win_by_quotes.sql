-- Ganar una oportunidad eligiendo qué cotizaciones se ganaron (decisión de Luis, 21 dic 2026).
--
--   · «Marcar ganada» con cotizaciones abiertas pregunta cuáles se ganaron. Todas: quedan Aceptadas y la
--     oportunidad se gana por su suma. Algunas: cada una se separa en su oportunidad Ganada (lo mismo que al
--     aceptar una parte de varias) y la original sigue abierta con lo que falta, para que el asesor la gestione.
--   · Sin cotizaciones (o solo borradores vacíos) se gana directo, con el valor escrito por el asesor.
--   · Ya no se puede pasar a la etapa ganada dejando cotizaciones abiertas: hay que decir cuáles se ganaron.
--   · Aceptar sigue pasando por las reglas de la cotización (aprobación, vigencia, segmento, ciudad): si una
--     falla, no se cierra nada.

create or replace function public.win_opportunity_parts(p_opp uuid, p_quotes uuid[])
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_o public.opportunities%rowtype;
  v_ids uuid[];
  v_n int;
  v_waiting text;
begin
  select * into v_o from public.opportunities where id = p_opp;
  if not found then
    raise exception 'La oportunidad no existe o no tienes acceso.' using errcode = '42501';
  end if;
  if v_o.is_closed then
    raise exception 'La oportunidad «%» ya está cerrada.', v_o.name using errcode = '23514';
  end if;
  if public.won_stage_of(v_o.pipeline_id) is null then
    raise exception 'El pipeline de «%» no tiene una etapa de tipo Ganada: corrígelo en Configuración → Pipelines.', v_o.name using errcode = '23514';
  end if;
  select coalesce(array_agg(distinct x), '{}') into v_ids from unnest(coalesce(p_quotes, '{}'::uuid[])) x where x is not null;
  if cardinality(v_ids) = 0 then
    raise exception 'Elige al menos una cotización ganada.' using errcode = '23514';
  end if;
  select count(*) into v_n from public.quotes q
  where q.id = any (v_ids) and q.opportunity_id = p_opp and q.currency = v_o.currency
    and public.quote_is_open_part(q.status) and not (q.status = 'Borrador' and q.net_total = 0);
  if v_n <> cardinality(v_ids) then
    raise exception 'Alguna de las cotizaciones elegidas ya no está abierta en esta oportunidad: vuelve a intentarlo.' using errcode = '23514';
  end if;
  select string_agg(q.quote_number, ', ' order by q.quote_number) into v_waiting
  from public.quotes q where q.id = any (v_ids) and q.status = 'En revisión';
  if v_waiting is not null then
    raise exception 'La cotización % espera aprobación: no se puede marcar ganada hasta que la aprueben.', v_waiting using errcode = '23514';
  end if;
  -- Una sola sentencia: las reglas de cada cotización corren antes y, si una falla, no cambia ninguna. Después,
  -- cada parte aceptada mueve la oportunidad (se separa ganada si quedan otras abiertas; la última gana la original).
  update public.quotes set status = 'Aceptada' where id = any (v_ids);
  get diagnostics v_n = row_count;
  if v_n <> cardinality(v_ids) then
    raise exception 'No tienes permiso para cambiar alguna de estas cotizaciones.' using errcode = '42501';
  end if;
  return case when (select o.is_won from public.opportunities o where o.id = p_opp) then 'won' else 'partial' end;
end;
$$;
revoke execute on function public.win_opportunity_parts(uuid, uuid[]) from public, anon;
grant execute on function public.win_opportunity_parts(uuid, uuid[]) to authenticated;

-- La etapa ganada no deja cotizaciones abiertas atrás.
create or replace function public.opportunity_won_needs_parts_closed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not new.is_won or old.is_won then
    return null;
  end if;
  if exists (select 1 from public.quotes q
             where q.opportunity_id = new.id and q.currency = new.currency
               and public.quote_is_open_part(q.status) and not (q.status = 'Borrador' and q.net_total = 0)) then
    raise exception 'Esta oportunidad tiene cotizaciones abiertas: usa «Marcar ganada» y elige cuáles se ganaron.' using errcode = '23514';
  end if;
  return null;
end;
$$;
revoke execute on function public.opportunity_won_needs_parts_closed() from public, anon, authenticated;
create trigger opportunities_won_needs_parts_closed after update of stage_id on public.opportunities
  for each row execute function public.opportunity_won_needs_parts_closed();
