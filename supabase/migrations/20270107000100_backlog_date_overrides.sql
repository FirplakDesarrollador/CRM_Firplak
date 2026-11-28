-- Pronóstico real: ajustes de fecha de pedidos (pedido de Luis, 2026-11-28).
--
-- Planeación de producción da a un pedido una fecha de un mes siguiente (sobre todo en constructores, ambiente MTO,
-- donde se reserva capacidad con holgura) y luego avisa que lo logrará adelantar, pero la fecha en SAP no se cambia.
-- Un administrador puede decidir en el CRM en qué mes debe contar ese pedido. Nunca se escribe en SAP.
--   · El ajuste es por pedido y mes de origen: mueve las líneas abiertas del pedido que SAP ubica en ese mes al mes
--     elegido (cuentan el último día de ese mes; si ya pasó, hoy).
--   · Queda quién lo hizo, cuándo y por qué. Se quita solo cuando el pedido se factura o SAP corrige la fecha.
--   · El pronóstico lo usa en todas sus vistas, y la lista deja ver cuánto del mes es decisión comercial.

create table public.sap_backlog_overrides (
  doc_entry bigint not null,
  source_month date not null check (source_month = date_trunc('month', source_month)::date),
  target_month date not null check (target_month = date_trunc('month', target_month)::date),
  note text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (doc_entry, source_month),
  check (target_month <> source_month)
);
alter table public.sap_backlog_overrides enable row level security;
comment on table public.sap_backlog_overrides is
  'Ajustes de fecha del pronóstico: en qué mes debe contar un pedido abierto de SAP, distinto del que da su fecha. Solo lo escriben las funciones.';

-- Cambia lo que devuelve (DocEntry, fecha según SAP y si está ajustado): se quita y se vuelve a crear.
drop function public.sap_backlog_lines();
create function public.sap_backlog_lines()
returns table (kind text, card_code text, doc_num text, forecast_date date, amount numeric, seller text,
               overdue_days int, customer_name text, base_date date, segment text, store_code text,
               doc_entry bigint, sap_date date, adjusted boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with t as (select (now() at time zone 'America/Bogota')::date as today),
  ext as (select c.card_code, public.sap_is_export(c.card_code) as export
          from (select distinct b.card_code from public.sap_backlog b
                where b.kind in ('order', 'delivery')
                  and b.batch = (select s.batch from public.sap_backlog_state s where s.id)) c),
  l as (select b.*, t.today,
               -- Sin días: Exterior, y los pedidos «Sin POD» (se facturan al despachar).
               coalesce(b.base_date, t.today)
                 + case when e.export or (b.kind = 'order' and lower(regexp_replace(coalesce(b.billing_type, ''), '\s', '', 'g')) = 'sinpod')
                        then 0 else public.sap_dispatch_lag_days() end as due
        from public.sap_backlog b
        join ext e on e.card_code = b.card_code
        cross join t
        where b.kind in ('order', 'delivery')
          and b.batch = (select s.batch from public.sap_backlog_state s where s.id))
  select l.kind, l.card_code, l.doc_num,
         -- Con ajuste de fecha, el pedido cuenta el último día del mes elegido (o hoy, si ese día ya pasó).
         case when o.doc_entry is not null then greatest((o.target_month + interval '1 month' - interval '1 day')::date, l.today)
              else greatest(l.due, l.today) end,
         l.amount, l.seller, greatest(l.today - l.due, 0), l.customer_name, l.base_date, l.segment, l.store_code,
         l.doc_entry, greatest(l.due, l.today), o.doc_entry is not null
  from l
  left join public.sap_backlog_overrides o
    on l.kind = 'order' and o.doc_entry = l.doc_entry and o.source_month = date_trunc('month', greatest(l.due, l.today))::date;
$$;
revoke execute on function public.sap_backlog_lines() from public, anon, authenticated;

create or replace function public.sap_agent_backlog_load(p_batch uuid, p_rows jsonb, p_last boolean)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  if not public.is_sap_agent() then raise exception 'Solo el agente de SAP' using errcode = '42501'; end if;
  if p_batch is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 2000 then
    raise exception 'Lote no válido' using errcode = '22023';
  end if;
  insert into public.sap_backlog (batch, kind, doc_entry, line_num, doc_num, card_code, customer_name, seller, base_date, amount, billing_type, segment, store_code)
  select p_batch, r ->> 0, (r ->> 1)::bigint, coalesce((r ->> 2)::int, 0), nullif(r ->> 3, ''),
         upper(regexp_replace(r ->> 4, '\s', '', 'g')), nullif(r ->> 5, ''), nullif(trim(r ->> 6), ''),
         nullif(r ->> 7, '')::date, round((r ->> 8)::numeric, 2), nullif(trim(r ->> 9), ''), nullif(trim(r ->> 10), ''),
         nullif(upper(regexp_replace(coalesce(r ->> 11, ''), '\s', '', 'g')), '')
  from jsonb_array_elements(p_rows) r
  where r ->> 0 in ('order', 'delivery', 'invoice', 'credit') and coalesce(r ->> 4, '') <> '' and (r ->> 8)::numeric > 0
  on conflict (batch, kind, doc_entry, line_num) do update set
    doc_num = excluded.doc_num, card_code = excluded.card_code, customer_name = excluded.customer_name,
    seller = excluded.seller, base_date = excluded.base_date, amount = excluded.amount, billing_type = excluded.billing_type, segment = excluded.segment, store_code = excluded.store_code;
  get diagnostics v_n = row_count;
  if p_last then
    update public.sap_backlog_state set batch = p_batch, loaded_at = now(),
      row_count = (select count(*) from public.sap_backlog b where b.batch = p_batch)
    where id;
    delete from public.sap_backlog b where b.batch <> p_batch;
    insert into public.sap_sellers (seller, user_id)
    select s.seller, public.sap_match_seller(s.seller)
    from (select distinct b.seller from public.sap_backlog b where b.batch = p_batch and b.seller is not null) s
    on conflict (seller) do nothing;
    -- Un ajuste de fecha deja de aplicar cuando el pedido ya no tiene líneas abiertas en el mes del que se movió:
    -- se facturó, se cerró, o planeación ya corrigió la fecha en SAP.
    delete from public.sap_backlog_overrides o
    where not exists (select 1 from public.sap_backlog_lines() l
                      where l.kind = 'order' and l.doc_entry = o.doc_entry
                        and date_trunc('month', l.sap_date)::date = o.source_month);
  end if;
  return v_n;
end;
$$;
revoke execute on function public.sap_agent_backlog_load(uuid, jsonb, boolean) from public, anon;
grant execute on function public.sap_agent_backlog_load(uuid, jsonb, boolean) to authenticated;

-- Pedidos que se pueden mover de mes: los abiertos que SAP ubica en un mes siguiente, y los que ya tienen ajuste.
-- Una fila por pedido y mes de origen. Misma visibilidad que el pronóstico real; solo quien personaliza puede ajustar.
create function public.forecast_shift_candidates(p_user uuid default null)
returns table (doc_entry bigint, doc_num text, customer_name text, seller text, channel text, segment text,
               source_month date, amount numeric, line_count bigint, sap_first date, sap_last date,
               target_month date, note text, adjusted_by text, adjusted_at timestamptz, can_adjust boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', now() at time zone 'America/Bogota')::date;
begin
  if p_user is null and not public.sap_sales_sees_all() then
    return;
  end if;
  if p_user is not null and not public.can_see_goal(p_user) then
    return;
  end if;
  return query
  select b.doc_entry, max(b.doc_num), max(b.customer_name), max(b.seller), max(c.channel), max(b.segment),
         date_trunc('month', b.sap_date)::date, sum(b.amount), count(*), min(b.sap_date), max(b.sap_date),
         max(o.target_month), max(o.note),
         (select coalesce(nullif(p.full_name, ''), p.email) from public.profiles p where p.id = (array_agg(o.created_by))[1]),
         max(o.created_at), public.has_perm('system', 'customize')
  from public.sap_backlog_lines() b
  left join public.sap_customers c on c.card_code = coalesce(b.store_code, b.card_code)
  left join public.sap_backlog_overrides o on o.doc_entry = b.doc_entry and o.source_month = date_trunc('month', b.sap_date)::date
  where b.kind = 'order' and b.amount > 0 and b.overdue_days <= public.sap_stale_days()
    and (date_trunc('month', b.sap_date)::date > v_month or o.doc_entry is not null)
    and (p_user is null or public.sap_backlog_is_of(p_user, b.seller, b.card_code))
  group by b.doc_entry, date_trunc('month', b.sap_date)::date
  order by date_trunc('month', b.sap_date)::date, sum(b.amount) desc;
end;
$$;
revoke execute on function public.forecast_shift_candidates(uuid) from public, anon;
grant execute on function public.forecast_shift_candidates(uuid) to authenticated;

-- Guarda (o quita, con p_target_month vacío) el mes en que debe contar un pedido. Solo quien personaliza el sistema.
create function public.set_backlog_override(p_doc_entry bigint, p_source_month date, p_target_month date, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', now() at time zone 'America/Bogota')::date;
  v_source date := date_trunc('month', p_source_month)::date;
  v_target date := date_trunc('month', p_target_month)::date;
begin
  if not public.has_perm('system', 'customize') then
    raise exception 'Solo un administrador puede ajustar la fecha de un pedido.' using errcode = '42501';
  end if;
  if p_target_month is null then
    delete from public.sap_backlog_overrides o where o.doc_entry = p_doc_entry and o.source_month = v_source;
    return;
  end if;
  if v_target < v_month then
    raise exception 'El mes elegido ya pasó.' using errcode = '22023';
  end if;
  if v_target = v_source then
    raise exception 'El pedido ya está en ese mes.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.sap_backlog_lines() l
                 where l.kind = 'order' and l.doc_entry = p_doc_entry and date_trunc('month', l.sap_date)::date = v_source) then
    raise exception 'El pedido no tiene líneas abiertas en ese mes.' using errcode = '22023';
  end if;
  insert into public.sap_backlog_overrides (doc_entry, source_month, target_month, note, created_by, created_at)
  values (p_doc_entry, v_source, v_target, nullif(trim(p_note), ''), auth.uid(), now())
  on conflict (doc_entry, source_month) do update set
    target_month = excluded.target_month, note = excluded.note, created_by = excluded.created_by, created_at = excluded.created_at;
end;
$$;
revoke execute on function public.set_backlog_override(bigint, date, date, text) from public, anon;
grant execute on function public.set_backlog_override(bigint, date, date, text) to authenticated;
