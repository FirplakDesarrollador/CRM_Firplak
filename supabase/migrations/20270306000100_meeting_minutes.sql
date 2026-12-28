-- Acta de reunión con compromisos (pedido del equipo comercial, decisiones de Luis del 28 dic 2026).
--
-- El asesor programa la reunión como siempre. Al llegar la hora toca «Iniciar reunión» y escribe el acta: objetivo,
-- contexto, asistentes y una lista de compromisos, cada uno con su fecha y su responsable. Al terminar:
--   · la reunión queda Completada;
--   · cada compromiso nuestro nace como Tarea pendiente, enlazada a la reunión y al cliente;
--   · los compromisos del cliente quedan en el acta y generan una sola tarea de seguimiento para el asesor;
--   · si fue presencial, nace además una Visita (cuenta para las metas de visitas).
-- Decisiones: «En curso» NO vuelve como estado: es una marca calculada (iniciada y aún pendiente), y solo
-- «Iniciar reunión» la activa. Una reunión hecha desde la cuenta suele hablar de varias obras, así que cada
-- compromiso puede apuntar a su propia oportunidad; hecha desde la oportunidad, los compromisos son de esa obra.

alter table public.activities
  add column started_at timestamptz,
  add column parent_activity_id uuid references public.activities (id) on delete set null;
create index activities_parent_idx on public.activities (parent_activity_id) where parent_activity_id is not null;
create index activities_in_progress_idx on public.activities (started_at) where started_at is not null and status = 'pending';
comment on column public.activities.started_at is 'Cuándo el asesor tocó «Iniciar reunión». Iniciada y pendiente = en curso (marca calculada, no un estado).';
comment on column public.activities.parent_activity_id is 'La reunión de la que salió esta actividad (tarea de un compromiso, o la visita que genera el acta).';

create table public.meeting_minutes (
  activity_id uuid primary key references public.activities (id) on delete cascade,
  objective text,
  context text,
  in_person boolean not null default true,
  finished_at timestamptz,
  visit_activity_id uuid references public.activities (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.meeting_minutes is 'Acta de una reunión. Sin finished_at es un borrador que el asesor va llenando.';

create table public.meeting_attendees (
  activity_id uuid not null references public.meeting_minutes (activity_id) on delete cascade,
  contact_id uuid not null references public.contacts (id) on delete cascade,
  primary key (activity_id, contact_id)
);

create table public.meeting_commitments (
  id uuid primary key default gen_random_uuid(),
  activity_id uuid not null references public.meeting_minutes (activity_id) on delete cascade,
  sort_order int not null default 0,
  description text not null,
  due_date date,
  responsible text not null default 'us' check (responsible in ('us', 'customer')),
  assignee_id uuid references public.profiles (id) on delete set null,
  opportunity_id uuid references public.opportunities (id) on delete set null,
  task_activity_id uuid references public.activities (id) on delete set null,
  done_at timestamptz
);
create index meeting_commitments_activity_idx on public.meeting_commitments (activity_id, sort_order);
create index meeting_commitments_opportunity_idx on public.meeting_commitments (opportunity_id) where opportunity_id is not null;
comment on column public.meeting_commitments.responsible is 'us = compromiso nuestro (nace como tarea al terminar); customer = del cliente (queda en el acta; done_at cuando cumple).';

alter table public.meeting_minutes enable row level security;
alter table public.meeting_attendees enable row level security;
alter table public.meeting_commitments enable row level security;
revoke all on public.meeting_minutes, public.meeting_attendees, public.meeting_commitments from public, anon;
grant select on public.meeting_minutes, public.meeting_attendees, public.meeting_commitments to authenticated;
-- Se lee el acta de las reuniones que la persona puede ver (decide la política de actividades). Solo escriben las funciones.
create policy "actas: ver" on public.meeting_minutes
  for select to authenticated using (exists (select 1 from public.activities a where a.id = meeting_minutes.activity_id));
create policy "asistentes: ver" on public.meeting_attendees
  for select to authenticated using (exists (select 1 from public.activities a where a.id = meeting_attendees.activity_id));
create policy "compromisos: ver" on public.meeting_commitments
  for select to authenticated using (exists (select 1 from public.activities a where a.id = meeting_commitments.activity_id));

-- La reunión que se va a tocar, comprobando que sea de quien llama (o que pueda editarla) y siga abierta.
create function public.meeting_for_minutes(p_activity uuid)
returns public.activities
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a public.activities%rowtype;
begin
  if auth.uid() is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  select * into v_a from public.activities where id = p_activity for update;
  if not found or v_a.activity_type <> 'meeting' then
    raise exception 'La reunión no existe.' using errcode = '42501';
  end if;
  if v_a.owner_id is distinct from auth.uid() and not public.can_edit_record('activities', v_a.owner_id) then
    raise exception 'Solo quien tiene asignada la reunión puede llevar su acta.' using errcode = '42501';
  end if;
  return v_a;
end;
$$;
revoke execute on function public.meeting_for_minutes(uuid) from public, anon, authenticated;

create function public.meeting_start(p_activity uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a public.activities%rowtype;
begin
  v_a := public.meeting_for_minutes(p_activity);
  if v_a.status <> 'pending' then
    raise exception 'Esta reunión ya está %: no se puede iniciar.', case v_a.status when 'completed' then 'completada' else 'cancelada' end
      using errcode = '23514';
  end if;
  if v_a.started_at is null then
    update public.activities set started_at = now() where id = p_activity returning started_at into v_a.started_at;
  end if;
  insert into public.meeting_minutes (activity_id) values (p_activity) on conflict do nothing;
  return v_a.started_at;
end;
$$;
revoke execute on function public.meeting_start(uuid) from public, anon;
grant execute on function public.meeting_start(uuid) to authenticated;

-- Guarda el acta tal como va (borrador o definitiva): objetivo, contexto, asistentes y compromisos.
-- p_minutes: { objective, context, in_person, attendees: [uuid], commitments: [{ description, due_date, responsible, assignee_id, opportunity_id }] }
create function public.meeting_write_minutes(p_a public.activities, p_minutes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.meeting_minutes m where m.activity_id = p_a.id and m.finished_at is not null) then
    raise exception 'El acta de esta reunión ya se terminó.' using errcode = '23514';
  end if;
  insert into public.meeting_minutes (activity_id, objective, context, in_person, updated_at)
  values (p_a.id, nullif(trim(p_minutes ->> 'objective'), ''), nullif(trim(p_minutes ->> 'context'), ''),
          coalesce((p_minutes ->> 'in_person')::boolean, true), now())
  on conflict (activity_id) do update
    set objective = excluded.objective, context = excluded.context, in_person = excluded.in_person, updated_at = now();

  -- Asistentes: solo contactos de la cuenta de la reunión (propios o compartidos con ella).
  delete from public.meeting_attendees where activity_id = p_a.id;
  insert into public.meeting_attendees (activity_id, contact_id)
  select distinct p_a.id, c.id
  from jsonb_array_elements_text(coalesce(p_minutes -> 'attendees', '[]'::jsonb)) x(id)
  join public.contacts c on c.id::text = x.id
  where p_a.account_id is not null
    and (c.account_id = p_a.account_id
         or exists (select 1 from public.contact_accounts ca where ca.contact_id = c.id and ca.account_id = p_a.account_id));

  -- Compromisos: los renglones con texto, en su orden. La oportunidad de cada uno debe ser de la misma cuenta;
  -- si la reunión es de una oportunidad, todos son de esa.
  delete from public.meeting_commitments where activity_id = p_a.id;
  insert into public.meeting_commitments (activity_id, sort_order, description, due_date, responsible, assignee_id, opportunity_id)
  select p_a.id, x.n, left(trim(x.c ->> 'description'), 500), nullif(x.c ->> 'due_date', '')::date,
         case when x.c ->> 'responsible' = 'customer' then 'customer' else 'us' end,
         case when x.c ->> 'responsible' = 'customer' then null
              else coalesce((select p.id from public.profiles p where p.id::text = x.c ->> 'assignee_id' and p.is_active), p_a.owner_id) end,
         coalesce(p_a.opportunity_id,
                  (select o.id from public.opportunities o where o.id::text = x.c ->> 'opportunity_id' and o.account_id = p_a.account_id))
  from jsonb_array_elements(coalesce(p_minutes -> 'commitments', '[]'::jsonb)) with ordinality x(c, n)
  where nullif(trim(x.c ->> 'description'), '') is not null;
end;
$$;
revoke execute on function public.meeting_write_minutes(public.activities, jsonb) from public, anon, authenticated;

create function public.meeting_save_draft(p_activity uuid, p_minutes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a public.activities%rowtype;
begin
  v_a := public.meeting_for_minutes(p_activity);
  if v_a.started_at is null then
    raise exception 'Primero inicia la reunión.' using errcode = '23514';
  end if;
  perform public.meeting_write_minutes(v_a, p_minutes);
end;
$$;
revoke execute on function public.meeting_save_draft(uuid, jsonb) from public, anon;
grant execute on function public.meeting_save_draft(uuid, jsonb) to authenticated;

-- Termina la reunión: guarda el acta, completa la reunión y crea las tareas (y la visita, si fue presencial).
-- Devuelve los ids de las actividades creadas, para sincronizarlas con Microsoft 365.
create function public.meeting_finish(p_activity uuid, p_minutes jsonb)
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
         end_at = case when end_at is null or end_at > now() then now() else end_at end,
         description = coalesce(nullif(trim(description), ''), v_m.objective)
   where id = p_activity;
  return v_created;
end;
$$;
revoke execute on function public.meeting_finish(uuid, jsonb) from public, anon;
grant execute on function public.meeting_finish(uuid, jsonb) to authenticated;

-- El cliente cumplió (o no) un compromiso suyo: lo marca quien lleva la reunión.
create function public.meeting_commitment_done(p_commitment uuid, p_done boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_activity uuid;
begin
  select c.activity_id into v_activity from public.meeting_commitments c where c.id = p_commitment and c.responsible = 'customer';
  if v_activity is null then
    raise exception 'El compromiso no existe.' using errcode = '42501';
  end if;
  perform public.meeting_for_minutes(v_activity);
  update public.meeting_commitments set done_at = case when p_done then now() else null end where id = p_commitment;
end;
$$;
revoke execute on function public.meeting_commitment_done(uuid, boolean) from public, anon;
grant execute on function public.meeting_commitment_done(uuid, boolean) to authenticated;

-- Reabrir o cancelar una reunión iniciada la saca de «en curso».
create function public.activity_started_reset()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'cancelled' or (new.status = 'pending' and old.status = 'completed') then
    new.started_at := null;
  end if;
  return new;
end;
$$;
revoke execute on function public.activity_started_reset() from public, anon, authenticated;
create trigger activities_started_reset before update of status on public.activities
  for each row when (new.started_at is not null) execute function public.activity_started_reset();
