-- Actividad «Visita» y enfoque por línea (Luis, 18 dic 2026).
-- «Visita»: la visita física que el comercial ya hizo, en la oficina del cliente (cuenta) o en el sitio del negocio
-- (oportunidad: una obra o proyecto). Se registra cuando ya ocurrió, así que nace completada, como la nota.
-- Enfoque: en qué líneas se centró la visita o la reunión. Opcional.

alter table public.activities drop constraint activities_activity_type_check;
alter table public.activities add constraint activities_activity_type_check
  check (activity_type in ('task', 'call', 'meeting', 'email', 'note', 'visit'));

alter table public.activities add column focus_lines text[] not null default '{}'
  constraint activities_focus_lines_check
  check (focus_lines <@ array['Baños', 'Cocinas', 'Labores', 'Hidromasajes', 'Grifería', 'Carpintería de Obra']);

comment on column public.activities.focus_lines is 'Líneas en las que se enfocó la visita o la reunión.';

create or replace function public.activity_defaults()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.account_id is null and new.opportunity_id is not null then
    select account_id into new.account_id from public.opportunities where id = new.opportunity_id;
  end if;
  if new.account_id is null and new.case_id is not null then
    select account_id, coalesce(new.contact_id, contact_id) into new.account_id, new.contact_id
      from public.cases where id = new.case_id;
  end if;
  if new.account_id is null and new.contact_id is not null then
    select account_id into new.account_id from public.contacts where id = new.contact_id;
  end if;
  if new.activity_type in ('note', 'email', 'visit') and tg_op = 'INSERT' and new.status = 'pending' then
    new.status := 'completed';
  end if;
  -- La visita sin fecha es de hoy (hora de Colombia): así aparece en listas, calendario e indicadores.
  if new.activity_type = 'visit' and tg_op = 'INSERT' and new.due_date is null then
    new.due_date := (now() at time zone 'America/Bogota')::date;
  end if;
  if new.status = 'completed' and new.completed_at is null then
    new.completed_at := now();
  elsif new.status <> 'completed' then
    new.completed_at := null;
  end if;
  return new;
end;
$$;
