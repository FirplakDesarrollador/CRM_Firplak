-- Acta de reunión: una reunión que se hace antes de la hora programada también se puede terminar.
--
-- Al terminar, la reunión se cierra con la hora actual como fin. Si estaba programada para más tarde (por ejemplo a
-- las 3 p. m. y el cliente la adelantó a las 10 a. m.), el fin quedaba antes del inicio y la regla «la hora de fin no
-- puede ser anterior a la de inicio» impedía terminarla. Ahora, en ese caso, el inicio pasa a ser la hora en que
-- el asesor la inició de verdad. El resto de la función no cambia.

create or replace function public.meeting_finish(p_activity uuid, p_minutes jsonb)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a public.activities%rowtype;
  v_m public.meeting_minutes%rowtype;
  v_c record;
  v_task uuid;
  v_created uuid[] := '{}';
  v_today date := (now() at time zone 'America/Bogota')::date;
  v_customer int;
  v_customer_due date;
  v_customer_list text;
begin
  v_a := public.meeting_for_minutes(p_activity);
  if v_a.status = 'cancelled' then
    raise exception 'Esta reunión está cancelada.' using errcode = '23514';
  end if;
  if v_a.started_at is null then
    raise exception 'Primero inicia la reunión.' using errcode = '23514';
  end if;
  perform public.meeting_write_minutes(v_a, p_minutes);
  select * into v_m from public.meeting_minutes where activity_id = p_activity;
  if v_m.objective is null then
    raise exception 'Escribe el objetivo de la reunión antes de terminarla.' using errcode = '23514';
  end if;
  if exists (select 1 from public.meeting_commitments c where c.activity_id = p_activity and c.due_date is null) then
    raise exception 'Cada compromiso necesita su fecha.' using errcode = '23514';
  end if;

  -- Compromisos nuestros: una tarea por cada uno, para quien lo asume.
  for v_c in select * from public.meeting_commitments c where c.activity_id = p_activity and c.responsible = 'us' order by c.sort_order loop
    insert into public.activities (activity_type, subject, description, status, due_date, owner_id, created_by,
                                   account_id, opportunity_id, contact_id, lead_id, parent_activity_id, is_demo)
    values ('task', left(v_c.description, 250), 'Compromiso de la reunión «' || v_a.subject || '».', 'pending', v_c.due_date,
            coalesce(v_c.assignee_id, v_a.owner_id), auth.uid(), v_a.account_id, v_c.opportunity_id, v_a.contact_id, v_a.lead_id,
            p_activity, v_a.is_demo)
    returning id into v_task;
    update public.meeting_commitments set task_activity_id = v_task where id = v_c.id;
    v_created := v_created || v_task;
  end loop;

  -- Compromisos del cliente: quedan en el acta y una sola tarea le recuerda al asesor hacerles seguimiento.
  select count(*), min(c.due_date), string_agg('• ' || c.description || ' (' || to_char(c.due_date, 'DD/MM/YYYY') || ')', E'\n' order by c.sort_order)
    into v_customer, v_customer_due, v_customer_list
    from public.meeting_commitments c where c.activity_id = p_activity and c.responsible = 'customer';
  if v_customer > 0 then
    insert into public.activities (activity_type, subject, description, status, due_date, owner_id, created_by,
                                   account_id, opportunity_id, contact_id, lead_id, parent_activity_id, is_demo)
    values ('task', left('Seguimiento a compromisos del cliente: ' || v_a.subject, 250), v_customer_list, 'pending', v_customer_due,
            v_a.owner_id, auth.uid(), v_a.account_id, v_a.opportunity_id, v_a.contact_id, v_a.lead_id, p_activity, v_a.is_demo)
    returning id into v_task;
    v_created := v_created || v_task;
  end if;

  -- Presencial: nace la visita (la regla de la visita exige a quién se visitó; sin eso, no se crea).
  if v_m.in_person and (v_a.account_id is not null or v_a.opportunity_id is not null or v_a.lead_id is not null or v_a.contact_id is not null) then
    insert into public.activities (activity_type, subject, description, due_date, location, focus_lines, owner_id, created_by,
                                   account_id, opportunity_id, contact_id, lead_id, delivery_point_id, parent_activity_id, is_demo)
    values ('visit', left('Visita · ' || v_a.subject, 250), v_m.objective, v_today, v_a.location, v_a.focus_lines, v_a.owner_id, auth.uid(),
            v_a.account_id, v_a.opportunity_id, v_a.contact_id, v_a.lead_id, v_a.delivery_point_id, p_activity, v_a.is_demo)
    returning id into v_task;
    update public.meeting_minutes set visit_activity_id = v_task where activity_id = p_activity;
  end if;

  update public.meeting_minutes set finished_at = now(), updated_at = now() where activity_id = p_activity;
  update public.activities
     set status = 'completed',
         -- Se hizo antes de la hora programada: queda con la hora en que de verdad empezó.
         start_at = case when start_at > now() then started_at else start_at end,
         end_at = case when end_at is null or end_at > now() then now() else end_at end,
         description = coalesce(nullif(trim(description), ''), v_m.objective)
   where id = p_activity;
  return v_created;
end;
$$;
revoke execute on function public.meeting_finish(uuid, jsonb) from public, anon;
grant execute on function public.meeting_finish(uuid, jsonb) to authenticated;
