-- Firplak CRM · Pronóstico: confirmar el mes de un cliente del exterior y la baja definitiva.
--
-- La proyección estadística de un distribuidor del exterior resta lo ya pedido de su compra usual y proyecta lo que
-- falta. Cuando el cliente ya dijo cuánto va a comprar, esa cifra sobra o se queda corta. Hasta ahora solo existía
-- «Dar de baja en <mes>». Ahora, por cliente y mes, quien administra confirma una de tres cosas:
--   · `closed`    «Cierra en lo ya pedido»: no falta nada; el mes queda en los pedidos puestos.
--   · `remaining` «Falta por pedir $X»: el mes cierra en lo pedido hoy más X (puede ser más o menos que la estadística).
--   · `skip`      «No compra este mes»: la baja de antes; el que compra cada cierto tiempo pasa al mes siguiente.
-- Se guarda la razón, quién, cuándo y lo que decía la estadística ese día, para medir después quién acierta más.
-- Aparte, la baja definitiva («Ya no compra»): el cliente no se proyecta más hasta que se le vuelva a facturar o hasta
-- que se restaure. Ninguna cifra cambia para quien no tenga confirmaciones.

alter table public.forecast_stat_dismissals
  add column mode text not null default 'skip' check (mode in ('skip', 'closed', 'remaining')),
  add column amount numeric check (amount is null or amount >= 0),
  add column placed_at numeric,
  add column stat_amount numeric;
comment on table public.forecast_stat_dismissals is
  'Confirmaciones de la proyección estadística por cliente (raíz de su código SAP) y mes: no compra (skip), cierra en lo ya pedido (closed) o falta por pedir un valor (remaining). Solo lo escriben las funciones.';

create table public.forecast_stat_pauses (
  unit_key text primary key,
  note text,
  paused_on date not null default ((now() at time zone 'America/Bogota')::date),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.forecast_stat_pauses enable row level security;
revoke all on public.forecast_stat_pauses from public, anon, authenticated;
comment on table public.forecast_stat_pauses is
  'Bajas definitivas de la proyección estadística: el cliente no se proyecta hasta que se le vuelva a facturar o se restaure. Solo lo escriben las funciones.';

drop function public.forecast_due_customers(uuid);
drop function public.forecast_stat_intl_plan();

create function public.forecast_stat_intl_plan()
returns table (unit_key text, unit_name text, kind text, interval_months int, ticket numeric, last_month date, due_month date,
               ordered_month date, next_month date, month_start date, base numeric, placed numeric, amount numeric,
               dismissed boolean, dismiss_note text, confirm_mode text, confirm_amount numeric, stat_amount numeric,
               paused boolean, pause_note text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'America/Bogota')::date;
  v_cur date := date_trunc('month', (now() at time zone 'America/Bogota'))::date;
  v_sales_until date := (select max(s.sale_date) from public.sap_sales s);
  v_ref date;
  v_from date;
  v_last date;
  v_factor numeric;
begin
  if v_sales_until is null then
    return;
  end if;
  v_ref := date_trunc('month', least(v_today, v_sales_until + 4))::date;
  v_from := (v_ref - interval '12 months')::date;
  v_last := (v_cur + make_interval(months => public.forecast_stat_horizon()))::date;
  v_factor := public.business_days(v_today, (v_cur + interval '1 month' - interval '1 day')::date)::numeric
              / greatest(public.business_days(v_cur, (v_cur + interval '1 month' - interval '1 day')::date), 1);
  return query
  with hist as (
    select public.sap_customer_root(s.card_code) as root, date_trunc('month', s.sale_date)::date as m, s.amount as a, s.customer_name as nm
    from public.sap_sales s
    left join public.sap_customers c on c.card_code = s.card_code
    where s.sale_date >= v_from and s.sale_date < v_ref
      and coalesce(s.channel, c.channel) = 'Canal Distribución'
      and public.sap_is_international(coalesce(s.zone, c.zone), s.card_code)
  ),
  bm as (select h.root, h.m, sum(h.a) as a from hist h where h.root is not null group by h.root, h.m),
  st as (select b.root, sum(b.a) as s12, count(*) filter (where b.a > 0) as np from bm b group by b.root),
  ac as (
    select b.root, count(*)::int as n, max(b.m) as lm
    from bm b join st s on s.root = b.root
    where s.np > 0 and s.s12 > 0 and b.a > 0 and b.a >= 0.3 * s.s12 / s.np
    group by b.root
  ),
  cl as (
    select s.root, s.s12, coalesce(a.n, 0) as n, a.lm,
           case when s.s12 <= 0 or coalesce(a.n, 0) < 2 then 'pool' when a.n >= 8 then 'monthly' else 'periodic' end as k
    from st s left join ac a on a.root = s.root
  ),
  un as (
    select c.root as u, c.k, case when c.k = 'monthly' then 1 else greatest(2, round(12.0 / c.n))::int end as iv,
           case when c.k = 'monthly' then c.s12 / 12 else c.s12 / c.n end as tk, c.lm,
           coalesce((select nullif(trim(sc.name), '') from public.sap_customers sc where sc.card_code = c.root),
                    (select (array_agg(h.nm order by h.a desc) filter (where h.nm is not null))[1] from hist h where h.root = c.root), c.root) as nm
    from cl c where c.k <> 'pool'
    union all
    select 'bolsa:exterior', 'pool', 1, sum(c.s12) / 12, null::date, 'Ocasionales y nuevos · Distribución internacional'
    from cl c where c.k = 'pool' having sum(c.s12) > 0
  ),
  months as (select g::date as m from generate_series(v_cur, v_last, interval '1 month') g),
  pl as (
    select date_trunc('month', x.day)::date as m, coalesce(u.u, 'bolsa:exterior') as u, sum(x.amount) as a
    from public.forecast_real_rows('year', v_cur, null) x
    left join un u on u.u = public.sap_customer_root(x.card_code) and u.k <> 'pool'
    where x.channel = 'Canal Distribución' and x.intl and x.day < (v_last + interval '1 month')
    group by 1, 2
  ),
  -- Para un periódico, lo ya puesto en un mes futuro que llega al 30 % de su compra usual es su compra.
  -- También es su compra el mes que se confirmó («cierra en lo ya pedido» o «falta por pedir»), aunque el pedido sea menor.
  od as (
    select x.u, max(x.m) as om
    from (
      select u.u, p.m from un u join pl p on p.u = u.u where u.k = 'periodic' and p.a >= 0.3 * u.tk
      union all
      select u.u, d.month_start from un u join public.forecast_stat_dismissals d on d.unit_key = u.u
      where u.k = 'periodic' and d.mode in ('closed', 'remaining') and d.month_start >= v_cur
    ) x
    group by x.u
  ),
  -- Baja definitiva: no se proyecta hasta que vuelva a facturársele (o hasta que se restaure).
  pa as (
    select z.unit_key as u, z.note
    from public.forecast_stat_pauses z
    where not exists (select 1 from public.sap_sales s where public.sap_customer_root(s.card_code) = z.unit_key and s.sale_date > z.paused_on)
  ),
  sch as (
    select u.*, o.om,
           (u.lm + make_interval(months => u.iv))::date as due,
           case when u.k = 'periodic' then (
             select min(g)::date
             from generate_series(greatest((coalesce(o.om, u.lm) + make_interval(months => u.iv))::date, v_cur)::timestamp,
                                  greatest((coalesce(o.om, u.lm) + make_interval(months => u.iv))::date, v_cur) + interval '36 months', interval '1 month') g
             where not exists (select 1 from public.forecast_stat_dismissals d where d.unit_key = u.u and d.month_start = g::date))
           when u.k = 'monthly' then (
             select min(g)::date from generate_series(v_cur::timestamp, v_cur + interval '36 months', interval '1 month') g
             where not exists (select 1 from public.forecast_stat_dismissals d where d.unit_key = u.u and d.month_start = g::date))
           end as nx
    from un u left join od o on o.u = u.u
  )
  select s.u, s.nm, s.k, s.iv, s.tk, s.lm, case when s.k = 'periodic' then s.due end, s.om, s.nx, mo.m,
         case when d.mode = 'remaining' then coalesce(d.placed_at, 0) + coalesce(d.amount, 0) when t.toca then s.tk else 0 end,
         greatest(coalesce(p.a, 0), 0),
         -- «Falta por pedir»: lo confirmado es el cierre del mes (lo pedido ese día más lo que faltaba); si después llegan
         -- más pedidos, lo que falta baja en esa medida.
         case when d.mode = 'remaining' then greatest(coalesce(d.placed_at, 0) + coalesce(d.amount, 0) - greatest(coalesce(p.a, 0), 0), 0)
              when t.toca then greatest(s.tk - greatest(coalesce(p.a, 0), 0), 0) * case when mo.m = v_cur then v_factor else 1 end else 0 end,
         d.unit_key is not null, d.note, d.mode, d.amount, d.stat_amount, z.u is not null, z.note
  from sch s
  cross join months mo
  left join pl p on p.u = s.u and p.m = mo.m
  left join public.forecast_stat_dismissals d on d.unit_key = s.u and d.month_start = mo.m
  left join pa z on z.u = s.u
  cross join lateral (select case
      when d.unit_key is not null or z.u is not null then false
      when s.k <> 'periodic' then true
      else mo.m >= s.nx and ((extract(year from age(mo.m, s.nx)) * 12 + extract(month from age(mo.m, s.nx)))::int % s.iv) = 0
    end as toca) t;
end;
$$;
revoke execute on function public.forecast_stat_intl_plan() from public, anon, authenticated;

create function public.forecast_due_customers(p_user uuid default null)
returns table (unit_key text, name text, country text, seller text, kind text, interval_months int, ticket numeric,
               last_month date, due_month date, ordered_month date, next_month date, status text,
               placed numeric, projected numeric, dismissals jsonb, can_adjust boolean, paused boolean, pause_note text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cur date := date_trunc('month', (now() at time zone 'America/Bogota'))::date;
begin
  if p_user is null and not public.sap_sales_sees_all() then
    return;
  end if;
  if p_user is not null and not public.can_see_goal(p_user) then
    return;
  end if;
  return query
  with pr as (select p.* from public.forecast_stat_intl_plan() p where p.kind <> 'pool'),
  u as (
    select p.unit_key as k, min(p.unit_name) as nm, min(p.kind) as kd, min(p.interval_months) as iv, min(p.ticket) as tk, min(p.last_month) as lm,
           min(p.due_month) as due, min(p.ordered_month) as om, min(p.next_month) as nx,
           coalesce(sum(p.placed) filter (where p.month_start = p.next_month), 0) as pl,
           coalesce(sum(p.amount) filter (where p.month_start = p.next_month), 0) as am,
           coalesce(jsonb_agg(jsonb_build_object('month', p.month_start, 'note', p.dismiss_note, 'mode', p.confirm_mode, 'amount', p.amount,
                                                'stat', p.stat_amount, 'placed', p.placed) order by p.month_start) filter (where p.dismissed), '[]'::jsonb) as ds,
           bool_or(p.paused) as pz, min(p.pause_note) as pn
    from pr p group by p.unit_key
  ),
  who as (
    select distinct on (public.sap_customer_root(s.card_code)) public.sap_customer_root(s.card_code) as root, s.seller as se,
           coalesce(nullif(trim(s.territory), ''), c.territory) as te
    from public.sap_sales s
    left join public.sap_customers c on c.card_code = s.card_code
    where public.sap_customer_root(s.card_code) in (select u.k from u)
    order by public.sap_customer_root(s.card_code), s.sale_date desc
  )
  select u.k, u.nm, w.te, w.se, u.kd, u.iv, u.tk, u.lm, u.due, u.om, u.nx,
         case when u.pz then 'paused'
              when u.kd = 'monthly' then 'monthly'
              when u.om is not null then 'ordered'
              when u.due < v_cur then 'overdue'
              when u.nx = v_cur then 'due'
              else 'upcoming' end,
         u.pl, u.am, u.ds, public.has_perm('system', 'customize'), u.pz, u.pn
  from u
  left join who w on w.root = u.k
  where p_user is null or w.se in (select z.seller from public.sap_sellers z where z.user_id = p_user)
  order by case when u.pz then 4 when u.kd = 'monthly' then 2 when u.om is not null then 3 else 1 end, u.nx, u.tk desc;
end;
$$;
revoke execute on function public.forecast_due_customers(uuid) from public, anon;
grant execute on function public.forecast_due_customers(uuid) to authenticated;

-- Confirma (o quita, con `p_mode` nulo) el mes de un cliente. Solo quien personaliza el sistema.
create function public.set_stat_confirmation(p_unit_key text, p_month date, p_mode text, p_amount numeric default null, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cur date := date_trunc('month', (now() at time zone 'America/Bogota'))::date;
  v_month date := date_trunc('month', p_month)::date;
  v_placed numeric;
  v_stat numeric;
begin
  if not public.has_perm('system', 'customize') then
    raise exception 'Solo un administrador puede dar de baja a un cliente de la proyección.' using errcode = '42501';
  end if;
  if p_mode is null then
    delete from public.forecast_stat_dismissals d where d.unit_key = p_unit_key and d.month_start = v_month;
    return;
  end if;
  if p_mode not in ('skip', 'closed', 'remaining') then
    raise exception 'Opción no válida.' using errcode = '22023';
  end if;
  if v_month is null or v_month < v_cur then
    raise exception 'El mes elegido ya pasó.' using errcode = '22023';
  end if;
  if v_month > (v_cur + make_interval(months => public.forecast_stat_horizon()))::date then
    raise exception 'El mes elegido está fuera de la proyección.' using errcode = '22023';
  end if;
  if p_mode = 'remaining' and (p_amount is null or p_amount < 0) then
    raise exception 'Escribe cuánto falta por pedir.' using errcode = '22023';
  end if;
  select p.placed, p.amount into v_placed, v_stat
  from public.forecast_stat_intl_plan() p where p.unit_key = p_unit_key and p.kind <> 'pool' and p.month_start = v_month;
  if not found then
    raise exception 'Ese cliente no está en la proyección.' using errcode = '22023';
  end if;
  insert into public.forecast_stat_dismissals (unit_key, month_start, note, created_by, created_at, mode, amount, placed_at, stat_amount)
  values (p_unit_key, v_month, nullif(trim(p_note), ''), auth.uid(), now(), p_mode,
          case when p_mode = 'remaining' then p_amount end, v_placed, v_stat)
  on conflict (unit_key, month_start) do update
    set note = excluded.note, created_by = excluded.created_by, created_at = excluded.created_at, mode = excluded.mode,
        amount = excluded.amount, placed_at = excluded.placed_at,
        -- Lo que decía la estadística se guarda la primera vez: después, el plan ya refleja la confirmación.
        stat_amount = coalesce(public.forecast_stat_dismissals.stat_amount, excluded.stat_amount);
end;
$$;
revoke execute on function public.set_stat_confirmation(text, date, text, numeric, text) from public, anon;
grant execute on function public.set_stat_confirmation(text, date, text, numeric, text) to authenticated;

-- La baja de antes sigue respondiendo igual: es la confirmación «no compra este mes».
create or replace function public.set_stat_dismissal(p_unit_key text, p_month date, p_dismissed boolean, p_note text default null)
returns void
language sql
security definer
set search_path = ''
as $$
  select public.set_stat_confirmation(p_unit_key, p_month, case when coalesce(p_dismissed, false) then 'skip' end, null, p_note);
$$;
revoke execute on function public.set_stat_dismissal(text, date, boolean, text) from public, anon;
grant execute on function public.set_stat_dismissal(text, date, boolean, text) to authenticated;

-- Baja definitiva (o su restauración). Solo quien personaliza el sistema.
create function public.set_stat_pause(p_unit_key text, p_paused boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.has_perm('system', 'customize') then
    raise exception 'Solo un administrador puede dar de baja a un cliente de la proyección.' using errcode = '42501';
  end if;
  if not coalesce(p_paused, false) then
    delete from public.forecast_stat_pauses z where z.unit_key = p_unit_key;
    return;
  end if;
  if not exists (select 1 from public.forecast_stat_intl_plan() p where p.unit_key = p_unit_key and p.kind <> 'pool') then
    raise exception 'Ese cliente no está en la proyección.' using errcode = '22023';
  end if;
  insert into public.forecast_stat_pauses (unit_key, note, created_by)
  values (p_unit_key, nullif(trim(p_note), ''), auth.uid())
  on conflict (unit_key) do update set note = excluded.note, created_by = excluded.created_by, created_at = now(),
    paused_on = (now() at time zone 'America/Bogota')::date;
end;
$$;
revoke execute on function public.set_stat_pause(text, boolean, text) from public, anon;
grant execute on function public.set_stat_pause(text, boolean, text) to authenticated;

-- Al adelantar un pedido a un mes: lo que la estadística todavía proyecta para ese cliente ese mes, para preguntar si
-- con ese pedido ya completó su compra. Sin fila si el cliente no se proyecta uno por uno o no le falta nada.
create function public.forecast_stat_for_order(p_doc_entry bigint, p_month date)
returns table (unit_key text, name text, month_start date, placed numeric, projected numeric, ticket numeric, confirm_mode text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.unit_key, p.unit_name, p.month_start, p.placed, p.amount, p.ticket, p.confirm_mode
  from public.forecast_stat_intl_plan() p
  where public.has_perm('system', 'customize')
    and p.kind <> 'pool' and p.month_start = date_trunc('month', p_month)::date and not p.paused
    and (p.amount > 0 or p.confirm_mode is not null)
    and p.unit_key in (select public.sap_customer_root(b.card_code) from public.sap_backlog b
                       where b.doc_entry = p_doc_entry and b.batch = (select s.batch from public.sap_backlog_state s))
  limit 1;
$$;
revoke execute on function public.forecast_stat_for_order(bigint, date) from public, anon;
grant execute on function public.forecast_stat_for_order(bigint, date) to authenticated;
