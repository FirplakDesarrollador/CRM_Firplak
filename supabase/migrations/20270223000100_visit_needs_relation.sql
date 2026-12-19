-- La visita debe decir a quién se visitó (Luis, 18 dic 2026): exige cuenta, oportunidad, prospecto o contacto.
-- Una visita suelta contaba para la meta del asesor sin quedar en el historial de ningún cliente.
-- Se exige al crearla y al editarla a mano; no cuando otra operación de la base la toca (p. ej. al eliminar la cuenta,
-- que deja la visita sin ella): por eso solo aplica en el primer nivel de disparadores.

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
    if new.account_id is null and new.opportunity_id is null and new.lead_id is null and new.contact_id is null
       and pg_trigger_depth() = 1 then
      raise exception 'La visita debe quedar ligada a una cuenta, una oportunidad, un prospecto o un contacto.'
        using errcode = 'check_violation';
    end if;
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
