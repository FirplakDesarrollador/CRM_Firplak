-- Acta de reunión hecha sin señal (pedido de Luis, 29 dic 2026: los asesores se reúnen en obras y sótanos sin red).
--
-- El asesor inicia la reunión, escribe el acta y la termina en el teléfono, sin conexión. Queda en la bandeja de
-- salida del dispositivo y, al volver la señal, llega aquí completa. Para el CRM es la misma acta de siempre (crea
-- las tareas de los compromisos, el seguimiento y la visita), con dos diferencias:
--   · las horas son las del teléfono: cuándo empezó y cuándo terminó de verdad, no cuándo llegó la señal. Nunca
--     quedan en el futuro, y el fin nunca antes del inicio;
--   · guarda de qué envío vino (`offline_id`), para que reenviar el mismo no cree nada dos veces y para distinguirlo
--     de un acta que alguien ya hubiera terminado en el CRM.

alter table public.meeting_minutes add column offline_id uuid;
comment on column public.meeting_minutes.offline_id is 'Envío del dispositivo del que vino el acta, si se hizo sin señal.';

create function public.meeting_finish_offline(p_activity uuid, p_minutes jsonb, p_started timestamptz, p_finished timestamptz, p_client uuid)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a public.activities%rowtype;
  v_now timestamptz := now();
  v_fin timestamptz := least(coalesce(p_finished, v_now), v_now);
  v_ini timestamptz := least(coalesce(p_started, v_fin), v_fin);
  v_created uuid[];
  v_visit uuid;
begin
  v_a := public.meeting_for_minutes(p_activity);
  -- El mismo envío otra vez (se perdió la respuesta): ya está hecho, no se repite.
  if p_client is not null and exists (select 1 from public.meeting_minutes m
                                      where m.activity_id = p_activity and m.finished_at is not null and m.offline_id = p_client) then
    return '{}';
  end if;
  if v_a.status = 'completed' then
    raise exception 'Esta reunión ya está completada en el CRM.' using errcode = '23514';
  end if;
  -- Empezó cuando el asesor la inició en el teléfono (si ya la había iniciado antes en el CRM, vale lo más antiguo).
  if v_a.status = 'pending' and (v_a.started_at is null or v_a.started_at > v_ini) then
    update public.activities set started_at = v_ini where id = p_activity;
  end if;
  insert into public.meeting_minutes (activity_id) values (p_activity) on conflict do nothing;

  v_created := public.meeting_finish(p_activity, p_minutes);

  update public.meeting_minutes set finished_at = v_fin, offline_id = p_client where activity_id = p_activity
  returning visit_activity_id into v_visit;
  update public.activities
     set start_at = case when start_at > v_fin then v_ini else start_at end,
         end_at = case when end_at is null or end_at > v_fin then v_fin else end_at end,
         completed_at = v_fin
   where id = p_activity;
  -- La visita es del día en que fue la reunión, no del día en que llegó la señal.
  if v_visit is not null then
    update public.activities set due_date = (v_fin at time zone 'America/Bogota')::date, completed_at = v_fin where id = v_visit;
  end if;
  return v_created;
end;
$$;
revoke all on function public.meeting_finish_offline(uuid, jsonb, timestamptz, timestamptz, uuid) from public, anon;
grant execute on function public.meeting_finish_offline(uuid, jsonb, timestamptz, timestamptz, uuid) to authenticated;
