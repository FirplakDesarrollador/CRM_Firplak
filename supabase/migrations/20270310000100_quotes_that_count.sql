-- Qué cotizaciones suman en la oportunidad (pedido del equipo comercial; decisión de Luis, 29 dic 2026).
--
-- Un asesor hace varias cotizaciones en la misma oportunidad para que el cliente compare; al final el cliente elige
-- una. Hasta hoy el valor de la oportunidad era la suma de todas sus cotizaciones abiertas, y eso inflaba el
-- pronóstico. Ahora:
--   · Con una sola cotización abierta, cuenta esa (como antes).
--   · Con varias, cuentan las que el asesor marca. Las marca en la pestaña «Cotizaciones» de la oportunidad o
--     respondiendo, al crear la nueva, si «se suma», «reemplaza a las anteriores» o «es una alternativa».
--   · Si hay varias y ninguna está marcada, cuenta solo la de menor valor. Mientras alguna esté sin responder hay
--     una tarea para el dueño de la oportunidad pidiéndole marcarlas; se completa sola cuando las marca.
--   · Una cotización que sale de otra (renovar una vencida, separar una entrega) hereda la marca de su origen.
--   · El pronóstico de ventas ubica la oportunidad con las fechas de entrega de las cotizaciones que cuentan.
--   · Ganada: sigue valiendo lo aceptado. «Marcar ganada» sigue preguntando cuáles se ganaron.
--
-- La marca vive en una tabla aparte y no en la cotización: marcar no debe pasar por las reglas de la cotización
-- (aprobación, vigencia, ciudad de entrega) ni cambiar su fecha de modificación.

create table public.quote_counting (
  quote_id uuid primary key references public.quotes (id) on delete cascade,
  choice boolean,                       -- lo que marcó el asesor; nulo = sin decidir
  counts boolean not null default true  -- si hoy suma en la oportunidad (lo calcula opportunity_parts_value)
);
comment on table public.quote_counting is 'Qué cotizaciones suman en el valor y el pronóstico de su oportunidad. Solo se escribe por funciones.';
alter table public.quote_counting enable row level security;
revoke all on public.quote_counting from public, anon, authenticated;
grant select on public.quote_counting to authenticated;
-- La ve quien ve la cotización (la RLS de cotizaciones decide dentro de la subconsulta).
create policy "cotizaciones que cuentan: ver" on public.quote_counting
  for select to authenticated using (exists (select 1 from public.quotes q where q.id = quote_id));

alter table public.opportunities add column quotes_review_task_id uuid references public.activities (id) on delete set null;
comment on column public.opportunities.quotes_review_task_id is
  'Tarea automática que pide marcar qué cotizaciones cuentan (mientras haya varias abiertas sin marcar).';

create or replace function public.opportunity_parts_value(p_opp uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_opp record;
  v_n int;
  v_open int := 0;
  v_marked int := 0;
  v_undecided int := 0;
  v_low uuid;
  v_task uuid;
  v_sum numeric;
  v_accepted numeric;
begin
  select o.id, o.currency, o.is_closed, o.is_won, o.owner_id, o.name, o.account_id, o.is_demo, o.quotes_review_task_id
    into v_opp from public.opportunities o where o.id = p_opp;
  if not found then
    return;
  end if;

  if not v_opp.is_closed then
    -- Una cotización que sale de otra (renovación de una vencida, entrega separada) hereda su marca: no es una
    -- alternativa nueva. Si la de origen no tenía marca: contaba → las dos quedan marcadas; no contaba → sigue sin marcar.
    insert into public.quote_counting (quote_id, choice)
    select x.id, x.v from (
      select q.id, s.id as source_id, coalesce(r.choice, case when coalesce(r.counts, true) then true end) as v, r.choice as source_choice,
             public.quote_is_open_part(s.status) as source_open
      from public.quotes q
      join public.quotes s on s.id = coalesce(q.split_from_id, q.renewed_from_id)
      left join public.quote_counting c on c.quote_id = q.id
      left join public.quote_counting r on r.quote_id = s.id
      where q.opportunity_id = p_opp and c.choice is null and public.quote_is_open_part(q.status)) y
    cross join lateral (values (y.id, y.v), (case when y.source_choice is null and y.source_open then y.source_id end, y.v)) x(id, v)
    where x.id is not null and x.v is not null
    on conflict (quote_id) do update set choice = excluded.choice where public.quote_counting.choice is null;

    -- Partes abiertas con contenido, en la moneda de la oportunidad.
    select count(*), count(*) filter (where c.choice), count(*) filter (where c.choice is null) into v_open, v_marked, v_undecided
    from public.quotes q left join public.quote_counting c on c.quote_id = q.id
    where q.opportunity_id = p_opp and q.currency = v_opp.currency
      and public.quote_is_open_part(q.status) and not (q.status = 'Borrador' and q.net_total = 0);
    if v_open > 1 and v_marked = 0 then
      -- Sin marcar: la de menor valor (entre las que el asesor no descartó, si queda alguna).
      select q.id into v_low
      from public.quotes q left join public.quote_counting c on c.quote_id = q.id
      where q.opportunity_id = p_opp and q.currency = v_opp.currency
        and public.quote_is_open_part(q.status) and not (q.status = 'Borrador' and q.net_total = 0)
      order by (c.choice is false), q.net_total, q.created_at, q.id limit 1;
    end if;
    insert into public.quote_counting (quote_id, counts)
    select q.id, case when v_open <= 1 then true when v_marked > 0 then coalesce(c.choice, false) else q.id = v_low end
    from public.quotes q left join public.quote_counting c on c.quote_id = q.id
    where q.opportunity_id = p_opp and q.currency = v_opp.currency
      and public.quote_is_open_part(q.status) and not (q.status = 'Borrador' and q.net_total = 0)
    on conflict (quote_id) do update set counts = excluded.counts
      where public.quote_counting.counts is distinct from excluded.counts;
  end if;

  -- La tarea de revisión: existe mientras haya varias abiertas y alguna sin responder; si no, se completa sola.
  if v_open > 1 and v_undecided > 0 then
    if not exists (select 1 from public.activities a where a.id = v_opp.quotes_review_task_id and a.status = 'pending') then
      insert into public.activities (activity_type, subject, description, status, due_date, owner_id, created_by,
                                     account_id, opportunity_id, is_demo)
      values ('task', left('Marca qué cotizaciones cuentan: ' || v_opp.name, 250),
              'Esta oportunidad tiene varias cotizaciones abiertas y falta decir cuáles cuentan. Mientras tanto su valor y el '
              || 'pronóstico toman solo las ya marcadas o, si no hay ninguna, la de menor valor. Entra a la oportunidad, pestaña '
              || '«Cotizaciones», y marca las que cuentan.',
              'pending', (now() at time zone 'America/Bogota')::date, v_opp.owner_id, coalesce(auth.uid(), v_opp.owner_id),
              v_opp.account_id, p_opp, v_opp.is_demo)
      returning id into v_task;
      update public.opportunities set quotes_review_task_id = v_task where id = p_opp;
    end if;
  elsif v_opp.quotes_review_task_id is not null then
    update public.activities set status = 'completed' where id = v_opp.quotes_review_task_id and status = 'pending';
    update public.opportunities set quotes_review_task_id = null where id = p_opp;
  end if;

  if v_opp.is_closed and not v_opp.is_won then
    return;  -- Perdida: conserva el valor con el que se perdió.
  end if;
  -- Cuentan las cotizaciones de su moneda con contenido (un borrador vacío no borra el valor escrito a mano).
  select count(*),
         coalesce(sum(q.net_total) filter (where public.quote_is_open_part(q.status) and coalesce(c.counts, true)), 0),
         sum(q.net_total) filter (where q.status = 'Aceptada')
    into v_n, v_sum, v_accepted
  from public.quotes q left join public.quote_counting c on c.quote_id = q.id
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

-- El asesor marca, en la oportunidad, cuáles cotizaciones abiertas cuentan.
create function public.opportunity_mark_quotes(p_opp uuid, p_quotes uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_o record;
  v_ids uuid[];
  v_n int;
begin
  select o.id, o.owner_id, o.currency, o.is_closed, o.name into v_o from public.opportunities o where o.id = p_opp;
  -- El ayudante devuelve nulo, no falso, cuando no hay acceso por equipo: por eso el coalesce.
  if not found or not coalesce(public.can_edit_team_record('opportunities', v_o.owner_id, p_opp), false) then
    raise exception 'La oportunidad no existe o no tienes permiso para cambiarla.' using errcode = '42501';
  end if;
  if v_o.is_closed then
    raise exception 'La oportunidad «%» ya está cerrada.', v_o.name using errcode = '23514';
  end if;
  select coalesce(array_agg(distinct x), '{}') into v_ids from unnest(coalesce(p_quotes, '{}'::uuid[])) x where x is not null;
  select count(*) into v_n from public.quotes q
  where q.id = any (v_ids) and q.opportunity_id = p_opp and q.currency = v_o.currency
    and public.quote_is_open_part(q.status) and not (q.status = 'Borrador' and q.net_total = 0);
  if cardinality(v_ids) = 0 or v_n <> cardinality(v_ids) then
    raise exception 'Marca al menos una cotización abierta de esta oportunidad.' using errcode = '23514';
  end if;
  insert into public.quote_counting (quote_id, choice)
  select q.id, q.id = any (v_ids) from public.quotes q
  where q.opportunity_id = p_opp and q.currency = v_o.currency and public.quote_is_open_part(q.status)
    and not (q.status = 'Borrador' and q.net_total = 0)
  on conflict (quote_id) do update set choice = excluded.choice;
  perform public.opportunity_parts_value(p_opp);
end;
$$;
revoke all on function public.opportunity_mark_quotes(uuid, uuid[]) from public, anon;
grant execute on function public.opportunity_mark_quotes(uuid, uuid[]) to authenticated;

-- Al crear otra cotización en la misma oportunidad, el asesor dice qué es frente a las demás:
--   'adds'        se suma: cuenta junto con las demás (las que estaban sin marcar quedan marcadas; las descartadas no);
--   'replaces'    reemplaza a las anteriores: solo cuenta esta (las otras siguen abiertas, sin sumar);
--   'alternative' es una alternativa: no suma. Las demás conservan su marca; si solo queda una sin marcar y ninguna
--                 marcada, esa es la que cuenta.
create function public.quote_set_part_role(p_quote uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_q record;
  v_o record;
begin
  select q.id, q.opportunity_id, q.currency, q.status into v_q from public.quotes q where q.id = p_quote;
  select o.id, o.owner_id, o.is_closed into v_o from public.opportunities o where o.id = v_q.opportunity_id;
  if v_o.id is null or not coalesce(public.can_edit_team_record('opportunities', v_o.owner_id, v_o.id), false) then
    raise exception 'La cotización no existe o no tienes permiso para cambiar su oportunidad.' using errcode = '42501';
  end if;
  if v_o.is_closed or not public.quote_is_open_part(v_q.status) then
    raise exception 'La cotización o su oportunidad ya están cerradas.' using errcode = '23514';
  end if;
  if p_role not in ('adds', 'replaces', 'alternative') then
    raise exception 'Opción no válida.' using errcode = '22023';
  end if;
  insert into public.quote_counting (quote_id, choice)
  select q.id,
         case when q.id = p_quote then p_role <> 'alternative'
              when p_role = 'replaces' then false
              when p_role = 'adds' then coalesce(c.choice, true)
              else c.choice end
  from public.quotes q left join public.quote_counting c on c.quote_id = q.id
  where q.opportunity_id = v_o.id and q.currency = v_q.currency and public.quote_is_open_part(q.status)
    and (q.id = p_quote or not (q.status = 'Borrador' and q.net_total = 0))
  on conflict (quote_id) do update set choice = excluded.choice;
  -- Ninguna marcada y una sola sin responder: no hay nada que elegir, cuenta esa.
  update public.quote_counting c set choice = true
  from public.quotes q
  where q.id = c.quote_id and q.opportunity_id = v_o.id and q.currency = v_q.currency and c.choice is null
    and public.quote_is_open_part(q.status) and not (q.status = 'Borrador' and q.net_total = 0)
    and 1 = (select count(*) from public.quotes q2 left join public.quote_counting c2 on c2.quote_id = q2.id
             where q2.opportunity_id = v_o.id and q2.currency = v_q.currency and c2.choice is null
               and public.quote_is_open_part(q2.status) and not (q2.status = 'Borrador' and q2.net_total = 0))
    and not exists (select 1 from public.quotes q3 join public.quote_counting c3 on c3.quote_id = q3.id
                    where q3.opportunity_id = v_o.id and q3.currency = v_q.currency and c3.choice
                      and public.quote_is_open_part(q3.status));
  perform public.opportunity_parts_value(v_o.id);
end;
$$;
revoke all on function public.quote_set_part_role(uuid, text) from public, anon;
grant execute on function public.quote_set_part_role(uuid, text) to authenticated;

-- El pronóstico ubica la oportunidad abierta con las entregas de las cotizaciones que cuentan.
create or replace function public.opportunity_schedule()
returns table (opportunity_id uuid, forecast_date date, share numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with base as (
    select o.id,
           coalesce(public.billing_date(o.estimated_delivery_date, a.billing_cutoff_day),
                    case when o.is_won then o.close_date end) as fallback
    from public.opportunities o
    left join public.accounts a on a.id = o.account_id
  ),
  lines as (
    select q.opportunity_id,
           coalesce(public.billing_date(coalesce(l.delivery_date, q.delivery_date), a.billing_cutoff_day), b.fallback) as d,
           l.line_total as total
    from public.quotes q
    join public.opportunities o on o.id = q.opportunity_id
    join base b on b.id = o.id
    join public.quote_line_items l on l.quote_id = q.id
    left join public.accounts a on a.id = q.account_id
    left join public.quote_counting c on c.quote_id = q.id
    where l.line_total > 0 and q.currency = o.currency
      and case when o.is_won then q.status = 'Aceptada'
               when o.is_closed then false
               else public.quote_is_open_part(q.status) and coalesce(c.counts, true) end
  ),
  by_date as (
    select l.opportunity_id, l.d, sum(l.total) as total, sum(sum(l.total)) over (partition by l.opportunity_id) as whole
    from lines l group by l.opportunity_id, l.d
  )
  select b.id, coalesce(d.d, b.fallback), coalesce(d.total / nullif(d.whole, 0), 1)
  from base b
  left join by_date d on d.opportunity_id = b.id
  where coalesce(d.d, b.fallback) is not null;
$$;

-- El pronóstico guardado se recalcula cuando cambia lo que cuenta.
create trigger forecast_cache_bump after insert or update or delete or truncate on public.quote_counting
  for each statement execute function public.forecast_cache_bump();
