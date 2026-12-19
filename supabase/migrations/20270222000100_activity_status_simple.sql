-- Estados de actividad más simples (Luis, 18 dic 2026).
-- 1) Se retira «En curso»: una actividad está pendiente, completada o cancelada. Las que estuvieran en curso
--    vuelven a pendiente (siguen abiertas).
-- 2) La visita siempre queda completada: se registra cuando ya ocurrió. Si se registró por error, se elimina.

update public.activities set status = 'pending' where status = 'in_progress';

alter table public.activities drop constraint activities_status_check;
alter table public.activities add constraint activities_status_check
  check (status in ('pending', 'completed', 'cancelled'));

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
  if new.activity_type in ('note', 'email') and tg_op = 'INSERT' and new.status = 'pending' then
    new.status := 'completed';
  end if;
  -- La visita ya ocurrió: completada siempre, al crearla y al editarla, llegue lo que llegue.
  if new.activity_type = 'visit' then
    new.status := 'completed';
    -- Sin fecha es de hoy (hora de Colombia): así aparece en listas, calendario e indicadores.
    if new.due_date is null then
      new.due_date := (now() at time zone 'America/Bogota')::date;
    end if;
  end if;
  if new.status = 'completed' and new.completed_at is null then
    new.completed_at := now();
  elsif new.status <> 'completed' then
    new.completed_at := null;
  end if;
  return new;
end;
$$;
