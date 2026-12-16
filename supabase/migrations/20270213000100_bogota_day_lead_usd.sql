-- Auditoría del 15 dic 2026, hallazgos 4 y 6.
--
-- (6) El «hoy» de la base era el del servidor (UTC): desde las 7 p. m. de Colombia ya era mañana, así que el indicador
--     contaba como vencidas las tareas y los cierres de hoy, mientras la agenda (que usa la hora de Bogotá) no.
--     Todo lo que quedaba con current_date pasa al día de Bogotá: crm_dashboard, opportunity_sync_stage, convert_lead
--     y los valores por defecto de opportunities.close_date y quotes.expiration_date.
-- (4) Al convertir un prospecto, el valor estimado se toma en la moneda de la cuenta destino: USD si es del mercado
--     Internacional. Antes iba siempre al campo de pesos y la regla de oportunidades en USD lo rechazaba.

-- Las dos funciones se reescriben tal como están hoy, cambiando solo la fecha del servidor por la de Bogotá.
do $do$
declare
  r record;
  v_def text;
begin
  for r in
    select p.oid, p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'public' and p.proname in ('crm_dashboard', 'opportunity_sync_stage') and p.prosrc ~* '\mcurrent_date\M'
  loop
    v_def := regexp_replace(pg_get_functiondef(r.oid), '\mcurrent_date\M', '(now() at time zone ''America/Bogota'')::date', 'gi');
    execute v_def;
  end loop;
end
$do$;

alter table public.opportunities alter column close_date set default ((now() at time zone 'America/Bogota')::date + 30);
alter table public.quotes alter column expiration_date set default ((now() at time zone 'America/Bogota')::date + 30);

create or replace function public.convert_lead(
  p_lead uuid,
  p_account_id uuid default null,
  p_account_name text default null,
  p_create_opportunity boolean default true,
  p_opportunity_name text default null,
  p_stage_id uuid default null,
  p_amount numeric default 0,
  p_close_date date default null,
  p_owner uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_lead public.leads%rowtype;
  v_account uuid := p_account_id;
  v_contact uuid;
  v_opp uuid;
  v_stage uuid := p_stage_id;
  v_owner uuid;
  v_usd boolean;
begin
  select * into v_lead from public.leads where id = p_lead for update;
  if not found then
    raise exception 'El prospecto no existe o no tienes acceso';
  end if;
  if v_lead.is_converted then
    raise exception 'El prospecto ya fue convertido';
  end if;
  v_owner := coalesce(p_owner, v_lead.owner_id, auth.uid());

  if v_account is null then
    -- La cuenta nueva nace como Prospecto: pasa a Cliente cuando compra (y ahí se le exige el NIT).
    insert into public.accounts (name, account_type, market, industry, segment, phone, website, billing_street, billing_city,
                                 billing_state, billing_country, annual_revenue, employees, rating, description, owner_id, business_unit)
    values (coalesce(nullif(trim(p_account_name), ''), v_lead.company), 'Prospecto', v_lead.market, v_lead.industry,
            v_lead.segment, v_lead.phone,
            v_lead.website, v_lead.street, v_lead.city, v_lead.state, v_lead.country, v_lead.annual_revenue,
            v_lead.employees, v_lead.rating, v_lead.description, v_owner, v_lead.business_unit)
    returning id into v_account;
  end if;

  insert into public.contacts (account_id, salutation, first_name, last_name, title, email, phone, mobile,
                               lead_source, mailing_street, mailing_city, mailing_state, mailing_country, owner_id)
  values (v_account, v_lead.salutation, v_lead.first_name, v_lead.last_name, v_lead.title, v_lead.email,
          v_lead.phone, v_lead.mobile, v_lead.lead_source, v_lead.street, v_lead.city, v_lead.state,
          v_lead.country, v_owner)
  returning id into v_contact;

  if p_create_opportunity then
    if v_stage is null then
      select s.id into v_stage
      from public.pipeline_stages s
      join public.pipelines p on p.id = s.pipeline_id
      where p.is_default and s.category = 'open'
      order by s.sort_order limit 1;
    end if;
    -- El valor llega en la moneda de la cuenta destino: en USD si es del mercado Internacional (el valor en pesos lo
    -- calcula la regla de oportunidades con la TRM vigente), en COP en los demás.
    select a.market = 'Internacional' into v_usd from public.accounts a where a.id = v_account;
    insert into public.opportunities (name, account_id, contact_id, pipeline_id, stage_id, amount, foreign_amount, close_date,
                                      lead_source, campaign_id, opportunity_type, owner_id)
    values (coalesce(nullif(trim(p_opportunity_name), ''), v_lead.company || ' · Nueva oportunidad'), v_account,
            v_contact, (select pipeline_id from public.pipeline_stages where id = v_stage), v_stage,
            case when v_usd then 0 else coalesce(p_amount, 0) end, case when v_usd then coalesce(p_amount, 0) end,
            coalesce(p_close_date, (now() at time zone 'America/Bogota')::date + 30), v_lead.lead_source,
            v_lead.campaign_id, 'Nuevo negocio', v_owner)
    returning id into v_opp;
  end if;

  update public.leads
     set status = 'Convertido', is_converted = true, converted_at = now(),
         converted_account_id = v_account, converted_contact_id = v_contact, converted_opportunity_id = v_opp
   where id = p_lead;

  -- Las actividades y campañas del prospecto pasan al nuevo contacto.
  update public.activities
     set contact_id = v_contact, account_id = v_account, opportunity_id = coalesce(opportunity_id, v_opp)
   where lead_id = p_lead;
  update public.campaign_members cm
     set contact_id = v_contact, lead_id = null
   where cm.lead_id = p_lead
     and not exists (select 1 from public.campaign_members x where x.campaign_id = cm.campaign_id and x.contact_id = v_contact);

  return jsonb_build_object('account_id', v_account, 'contact_id', v_contact, 'opportunity_id', v_opp);
end;
$$;
