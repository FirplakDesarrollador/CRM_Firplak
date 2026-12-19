-- Metas de visitas por asesor y por línea de enfoque, y su resumen para Indicadores y Metas (Luis, 18 dic 2026).
-- Reglas aprobadas: la visita con dos enfoques cuenta una vez en el total y una vez en cada línea; la meta del
-- equipo es la suma de la de sus asesores; «Sin enfoque» se muestra aparte, sin meta; solo cuentan las visitas.

create table public.visit_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  month_start date not null check (extract(day from month_start) = 1),
  -- '' = total de visitas del mes; si no, una línea de enfoque.
  focus_line text not null default ''
    check (focus_line in ('', 'Baños', 'Cocinas', 'Labores', 'Hidromasajes', 'Grifería', 'Carpintería de Obra')),
  target integer not null check (target >= 0),
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, month_start, focus_line)
);
create trigger visit_goals_updated_at before update on public.visit_goals
  for each row execute function public.set_updated_at();

-- Mismas reglas que las metas comerciales: las ve su dueño y sus superiores; las define el gerente, nadie la propia.
alter table public.visit_goals enable row level security;
create policy "metas de visitas: ver" on public.visit_goals for select to authenticated using (public.can_see_goal(user_id));
create policy "metas de visitas: crear" on public.visit_goals for insert to authenticated with check (public.can_manage_goal(user_id));
create policy "metas de visitas: editar" on public.visit_goals for update to authenticated
  using (public.can_manage_goal(user_id)) with check (public.can_manage_goal(user_id));
create policy "metas de visitas: borrar" on public.visit_goals for delete to authenticated using (public.can_manage_goal(user_id));
revoke all on public.visit_goals from anon;
grant select, insert, update, delete on public.visit_goals to authenticated;

create index activities_visits_idx on public.activities (due_date, owner_id) where activity_type = 'visit';

-- Visitas hechas y su meta, por asesor y por línea ('' = total, 'Sin enfoque' = visitas sin casilla marcada).
-- Corre con los permisos de quien consulta: solo cuenta las visitas y las metas que esa persona puede ver.
create function public.visit_focus_summary(p_from date, p_to date, p_owner uuid default null)
returns table (user_id uuid, user_name text, focus_line text, visits integer, target integer)
language sql
stable
security invoker
set search_path = ''
as $$
  with v as (
    select a.owner_id, a.focus_lines
      from public.activities a
     where a.activity_type = 'visit' and a.status = 'completed' and a.owner_id is not null
       and a.due_date between p_from and p_to
       and (p_owner is null or a.owner_id = p_owner)
  ),
  counts as (
    select v.owner_id, ''::text as line, count(*)::integer as n from v group by 1
    union all
    select v.owner_id, l.line, count(*)::integer from v cross join lateral unnest(v.focus_lines) as l(line) group by 1, 2
    union all
    select v.owner_id, 'Sin enfoque', count(*)::integer from v where v.focus_lines = '{}' group by 1
  ),
  goals as (
    select g.user_id, g.focus_line, sum(g.target)::integer as t
      from public.visit_goals g
     where g.month_start >= date_trunc('month', p_from)::date and g.month_start <= p_to
       and (p_owner is null or g.user_id = p_owner)
     group by 1, 2
  ),
  keys as (
    select c.owner_id as uid, c.line from counts c
    union
    select g.user_id, g.focus_line from goals g
  )
  select k.uid, coalesce(p.full_name, '—'), k.line, coalesce(c.n, 0), g.t
    from keys k
    left join public.profiles p on p.id = k.uid
    left join counts c on c.owner_id = k.uid and c.line = k.line
    left join goals g on g.user_id = k.uid and g.focus_line = k.line
   order by 2, 3;
$$;
revoke all on function public.visit_focus_summary(date, date, uuid) from public, anon;
grant execute on function public.visit_focus_summary(date, date, uuid) to authenticated;
