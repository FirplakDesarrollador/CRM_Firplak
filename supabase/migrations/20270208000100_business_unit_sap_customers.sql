-- Firplak CRM · Unidad de negocio (Firplak / CEFI) e importación de clientes desde SAP.
--
-- CEFI es una planta del grupo: sus negocios (carpintería de obra, sobre todo) se facturan a otra sucursal del mismo
-- cliente en SAP, que se distingue por el centro de costos del cliente (GV-CEFI1). Finanzas liquida con eso.
--   · accounts.sap_cost_center: centro de costos del cliente en SAP. Lo trae el agente; nadie lo escribe.
--   · accounts.business_unit: Firplak o CEFI. Con centro de costos manda SAP; sin él (prospecto), lo elige el asesor.
--   · leads.business_unit: el prospecto nace ya con su unidad y la lleva a la cuenta al convertirlo.
--   · opportunities.business_unit: copia de la unidad de su cuenta, para filtrar y medir aparte.
--   · sap_customers.cost_center: el maestro del agente lo trae, para avisar al enlazar una cuenta con una sucursal.
--   · Importar clientes desde SAP a demanda (como los productos): solicitudes «customer_preview» y
--     «customer_import», y sap_agent_import_customers, que crea o completa cuentas por Código SAP.

create function public.business_unit_of(p_cost_center text)
returns text
language sql
immutable
as $$
  select case when nullif(btrim(p_cost_center), '') is null then null
              when upper(btrim(p_cost_center)) like 'GV-CEFI%' then 'CEFI' else 'Firplak' end;
$$;
comment on function public.business_unit_of(text) is 'Unidad de negocio que corresponde a un centro de costos de SAP: GV-CEFI… es CEFI; cualquier otro, Firplak.';

alter table public.sap_customers add column cost_center text;
comment on column public.sap_customers.cost_center is 'Centro de costos del cliente en SAP (U_CentrodeCtos). GV-CEFI1 identifica las sucursales de la planta CEFI.';

alter table public.accounts add column sap_cost_center text;
alter table public.accounts add column business_unit text not null default 'Firplak';
alter table public.accounts add constraint accounts_business_unit_check check (business_unit in ('Firplak', 'CEFI'));
comment on column public.accounts.sap_cost_center is 'Centro de costos del cliente en SAP. Lo trae el agente de SAP; decide la unidad de negocio.';
comment on column public.accounts.business_unit is 'Unidad de negocio: Firplak o CEFI. Si la cuenta tiene centro de costos de SAP, sale de él; si no, la elige quien la crea.';
create index accounts_business_unit_idx on public.accounts (business_unit) where business_unit <> 'Firplak';

alter table public.leads add column business_unit text not null default 'Firplak';
alter table public.leads add constraint leads_business_unit_check check (business_unit in ('Firplak', 'CEFI'));
comment on column public.leads.business_unit is 'Unidad de negocio para la que se trabaja el prospecto (Firplak o CEFI). Pasa a la cuenta al convertirlo.';

alter table public.opportunities add column business_unit text not null default 'Firplak';
alter table public.opportunities add constraint opportunities_business_unit_check check (business_unit in ('Firplak', 'CEFI'));
comment on column public.opportunities.business_unit is 'Unidad de negocio de la cuenta de la oportunidad (copia mantenida por la base).';
create index opportunities_business_unit_idx on public.opportunities (business_unit) where business_unit <> 'Firplak';

-- Cuenta: al enlazarla con un Código SAP toma el centro de costos del maestro; con centro de costos, la unidad es
-- la de SAP. El nombre del disparador lo ordena después del que normaliza el Código SAP.
create function public.account_sap_cost_center()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_center text;
begin
  new.business_unit := coalesce(new.business_unit, 'Firplak');
  new.sap_cost_center := nullif(upper(btrim(new.sap_cost_center)), '');
  if new.sap_card_code is null then
    new.sap_cost_center := null;
  elsif tg_op = 'INSERT' or new.sap_card_code is distinct from old.sap_card_code then
    -- Si quien guarda no trae el centro (o dejó el de la sucursal anterior), se busca el de la sucursal nueva.
    if tg_op = 'INSERT' and new.sap_cost_center is null or tg_op = 'UPDATE' and new.sap_cost_center is not distinct from old.sap_cost_center then
      select c.cost_center into v_center from public.sap_customers c where c.card_code = new.sap_card_code;
      new.sap_cost_center := v_center;
    end if;
  end if;
  if new.sap_cost_center is not null then
    new.business_unit := public.business_unit_of(new.sap_cost_center);
  end if;
  return new;
end;
$$;
revoke execute on function public.account_sap_cost_center() from public, anon, authenticated;
create trigger accounts_sap_cost_center before insert or update on public.accounts
  for each row execute function public.account_sap_cost_center();

-- Un formulario que manda la unidad vacía deja la de siempre.
create function public.lead_business_unit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.business_unit := coalesce(new.business_unit, 'Firplak');
  return new;
end;
$$;
create trigger leads_business_unit before insert or update on public.leads
  for each row execute function public.lead_business_unit();

-- Oportunidad: lleva la unidad de su cuenta.
create function public.opportunity_business_unit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.business_unit := coalesce((select a.business_unit from public.accounts a where a.id = new.account_id), 'Firplak');
  return new;
end;
$$;
revoke execute on function public.opportunity_business_unit() from public, anon, authenticated;
create trigger opportunities_business_unit before insert or update of account_id, business_unit on public.opportunities
  for each row execute function public.opportunity_business_unit();

create function public.account_unit_to_opportunities()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.opportunities o set business_unit = new.business_unit
  where o.account_id = new.id and o.business_unit is distinct from new.business_unit;
  return null;
end;
$$;
revoke execute on function public.account_unit_to_opportunities() from public, anon, authenticated;
-- Sin lista de columnas: la unidad también cambia sola (por el centro de costos), sin venir en el UPDATE.
create trigger accounts_unit_to_opportunities after update on public.accounts
  for each row when (new.business_unit is distinct from old.business_unit) execute function public.account_unit_to_opportunities();

-- El prospecto lleva su unidad a la cuenta que nace al convertirlo.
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
    insert into public.opportunities (name, account_id, contact_id, pipeline_id, stage_id, amount, close_date,
                                      lead_source, campaign_id, opportunity_type, owner_id)
    values (coalesce(nullif(trim(p_opportunity_name), ''), v_lead.company || ' · Nueva oportunidad'), v_account,
            v_contact, (select pipeline_id from public.pipeline_stages where id = v_stage), v_stage,
            coalesce(p_amount, 0), coalesce(p_close_date, current_date + 30), v_lead.lead_source,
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

-- El agente de SAP también puede crear clientes (al importarlos).
create or replace function public.account_customer_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- El agente de SAP crea clientes al importarlos (sap_agent_import_customers).
  if auth.uid() is null or public.has_perm('system', 'manage_customers') or public.is_sap_agent() then
    return new;
  end if;
  if (tg_op = 'INSERT' and (new.account_type = 'Cliente' or nullif(trim(new.sap_card_code), '') is not null))
     or (tg_op = 'UPDATE' and ((new.account_type = 'Cliente') is distinct from (old.account_type = 'Cliente')
                               or nullif(trim(new.sap_card_code), '') is distinct from nullif(trim(old.sap_card_code), ''))) then
    raise exception 'Tu perfil no puede pasar una cuenta a Cliente ni cambiar su Código SAP. Guárdala como Prospecto y usa «Solicitar creación como cliente».'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Maestro de clientes del agente, ahora con el centro de costos.
-- Filas: [CardCode, nombre, canal, zona, territorio, código de subgrupo, subgrupo, centro de costos].
create or replace function public.sap_agent_customers_load(p_batch uuid, p_rows jsonb, p_last boolean)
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
  insert into public.sap_customers (card_code, name, channel, zone, territory, subgroup_code, subgroup, cost_center, batch, synced_at)
  select distinct on (upper(regexp_replace(r ->> 0, '\s', '', 'g')))
         upper(regexp_replace(r ->> 0, '\s', '', 'g')), nullif(trim(r ->> 1), ''), nullif(trim(r ->> 2), ''), nullif(trim(r ->> 3), ''),
         nullif(trim(r ->> 4), ''), nullif(trim(r ->> 5), ''), nullif(trim(r ->> 6), ''), nullif(upper(trim(r ->> 7)), ''), p_batch, now()
  from jsonb_array_elements(p_rows) r
  where coalesce(trim(r ->> 0), '') <> ''
  on conflict (card_code) do update set
    name = excluded.name, channel = excluded.channel, zone = excluded.zone, territory = excluded.territory,
    subgroup_code = excluded.subgroup_code, subgroup = excluded.subgroup, cost_center = excluded.cost_center, batch = excluded.batch, synced_at = excluded.synced_at;
  get diagnostics v_n = row_count;
  if p_last then
    delete from public.sap_customers c where c.batch <> p_batch;
    -- Las cuentas ya enlazadas toman el centro de costos de SAP (y con él, su unidad de negocio).
    update public.accounts a set sap_cost_center = c.cost_center
    from public.sap_customers c
    where c.card_code = a.sap_card_code and c.cost_center is not null and c.cost_center is distinct from a.sap_cost_center;
  end if;
  return v_n;
end;
$$;

-- ---------------------------------------------------------------------------
-- Solicitudes al agente: importar clientes. Las pide quien maneja clientes («manage_customers») o la administración.
-- ---------------------------------------------------------------------------
alter table public.sap_requests drop constraint sap_requests_kind_check;
alter table public.sap_requests add constraint sap_requests_kind_check
  check (kind in ('product_preview', 'product_import', 'customer_preview', 'customer_import'));
drop policy "sap solicitudes: leer" on public.sap_requests;
drop policy "sap solicitudes: crear" on public.sap_requests;
create policy "sap solicitudes: leer" on public.sap_requests for select to authenticated
  using (public.has_perm('system', 'customize')
    or (kind in ('customer_preview', 'customer_import') and requested_by = (select auth.uid()) and public.has_perm('system', 'manage_customers')));
create policy "sap solicitudes: crear" on public.sap_requests for insert to authenticated
  with check ((public.has_perm('system', 'customize')
      or (kind in ('customer_preview', 'customer_import') and public.has_perm('system', 'manage_customers')))
    and status = 'pending' and requested_by = auth.uid()
    and result is null and error is null and started_at is null and finished_at is null);

-- Crea o completa cuentas a partir de clientes de SAP, por Código SAP.
--   · Cuenta nueva: nace como Cliente con lo que trae SAP. El propietario es el asesor de SAP si está enlazado a un
--     usuario del CRM; si no, quien pidió la importación.
--   · Cuenta que ya existe: solo se llena lo que está vacío; el centro de costos siempre es el de SAP.
--   · Sucursales: si ya hay una cuenta principal del mismo NIT (la que tiene sucursales o, si ninguna, la «-01»),
--     la cuenta nueva queda colgada de ella.
--   · Con «with_contacts», agrega las personas de contacto de SAP que la cuenta no tenga.
-- Fila: { code, name, tax_id, channel, zone, phone, email, website, payment_terms, cost_center, seller, currency,
--         billing: {street, city, state, country}, shipping: {…}, contacts: [{name, position, phone, mobile, email}] }.
create function public.sap_agent_import_customers(p_rows jsonb, p_request uuid default null, p_options jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r jsonb; c jsonb;
  v_code text; v_name text; v_root text; v_id uuid; v_parent uuid; v_owner uuid; v_requester uuid;
  v_zone text; v_market text; v_industry text; v_center text;
  v_created int := 0; v_updated int := 0; v_contacts int := 0; v_linked int := 0;
  v_errors text[] := '{}';
  v_with_contacts constant boolean := coalesce((p_options ->> 'with_contacts')::boolean, false);
  v_zones constant text[] := array['Antioquia', 'Centro del País', 'Costa Atlántica', 'Sur Occidente', 'Tolima Grande', 'Eje Cafetero', 'Santanderes', 'Córdoba, Sucre y Urabá'];
  t text;
begin
  if not public.is_sap_agent() then raise exception 'Solo el agente de SAP' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 200 then
    raise exception 'Lote no válido' using errcode = '22023';
  end if;
  select q.requested_by into v_requester from public.sap_requests q where q.id = p_request;

  for r in select * from jsonb_array_elements(p_rows) loop
    v_code := nullif(upper(regexp_replace(coalesce(r ->> 'code', ''), '\s', '', 'g')), '');
    continue when v_code is null;
    begin
      v_name := coalesce(nullif(btrim(r ->> 'name'), ''), v_code);
      v_center := nullif(upper(btrim(r ->> 'cost_center')), '');
      -- Zona: la del CRM que se escribe igual (sin tildes ni mayúsculas). «Exterior» es mercado internacional.
      v_zone := null;
      foreach t in array v_zones || coalesce((select array_agg(pv.value) from public.picklist_values pv where pv.object = 'accounts' and pv.field = 'zone' and pv.is_active), '{}') loop
        if btrim(public.sap_norm(t)) = btrim(public.sap_norm(r ->> 'zone')) then v_zone := t; exit; end if;
      end loop;
      v_market := case when btrim(public.sap_norm(r ->> 'zone')) = 'EXTERIOR' or upper(coalesce(r ->> 'currency', '')) = 'USD' then 'Internacional' else 'Nacional' end;
      v_industry := case when r ->> 'channel' in ('Canal Constructores', 'Canal Distribución', 'Canal B2C') then r ->> 'channel' end;
      select s.user_id into v_owner from public.sap_sellers s where s.seller = nullif(btrim(r ->> 'seller'), '') and s.user_id is not null;
      v_owner := coalesce(v_owner, v_requester);

      select a.id into v_id from public.accounts a where a.sap_card_code = v_code;
      if v_id is null then
        -- Cuenta principal del mismo NIT, si ya está definida o se puede deducir.
        v_root := regexp_replace(v_code, '-\d+$', '');
        v_parent := null;
        if v_root <> v_code then
          select o.id into v_parent from public.accounts o
          where regexp_replace(o.sap_card_code, '-\d+$', '') = v_root and o.parent_account_id is null
            and (exists (select 1 from public.accounts h where h.parent_account_id = o.id) or o.sap_card_code ~ '-0?1$')
          order by exists (select 1 from public.accounts h where h.parent_account_id = o.id) desc, o.sap_card_code
          limit 1;
        end if;
        insert into public.accounts (name, account_type, market, industry, zone, tax_id, sap_card_code, sap_cost_center, phone, email, website,
                                     payment_terms, billing_street, billing_city, billing_state, billing_country,
                                     shipping_street, shipping_city, shipping_state, shipping_country, parent_account_id, owner_id)
        values (v_name, 'Cliente', v_market, v_industry, v_zone, nullif(btrim(r ->> 'tax_id'), ''), v_code, v_center,
                nullif(btrim(r ->> 'phone'), ''), nullif(lower(btrim(r ->> 'email')), ''), nullif(btrim(r ->> 'website'), ''),
                nullif(btrim(r ->> 'payment_terms'), ''),
                nullif(btrim(r #>> '{billing,street}'), ''), nullif(btrim(r #>> '{billing,city}'), ''), nullif(btrim(r #>> '{billing,state}'), ''), nullif(btrim(r #>> '{billing,country}'), ''),
                nullif(btrim(r #>> '{shipping,street}'), ''), nullif(btrim(r #>> '{shipping,city}'), ''), nullif(btrim(r #>> '{shipping,state}'), ''), nullif(btrim(r #>> '{shipping,country}'), ''),
                v_parent, v_owner)
        returning id into v_id;
        v_created := v_created + 1;
        if v_parent is not null then v_linked := v_linked + 1; end if;
      else
        update public.accounts a set
          sap_cost_center = coalesce(v_center, a.sap_cost_center),
          tax_id = coalesce(nullif(btrim(a.tax_id), ''), nullif(btrim(r ->> 'tax_id'), '')),
          industry = coalesce(nullif(btrim(a.industry), ''), v_industry),
          zone = coalesce(nullif(btrim(a.zone), ''), v_zone),
          phone = coalesce(nullif(btrim(a.phone), ''), nullif(btrim(r ->> 'phone'), '')),
          email = coalesce(nullif(btrim(a.email), ''), nullif(lower(btrim(r ->> 'email')), '')),
          website = coalesce(nullif(btrim(a.website), ''), nullif(btrim(r ->> 'website'), '')),
          payment_terms = coalesce(nullif(btrim(a.payment_terms), ''), nullif(btrim(r ->> 'payment_terms'), '')),
          billing_street = coalesce(nullif(btrim(a.billing_street), ''), nullif(btrim(r #>> '{billing,street}'), '')),
          billing_city = coalesce(nullif(btrim(a.billing_city), ''), nullif(btrim(r #>> '{billing,city}'), '')),
          billing_state = coalesce(nullif(btrim(a.billing_state), ''), nullif(btrim(r #>> '{billing,state}'), '')),
          billing_country = coalesce(nullif(btrim(a.billing_country), ''), nullif(btrim(r #>> '{billing,country}'), '')),
          shipping_street = coalesce(nullif(btrim(a.shipping_street), ''), nullif(btrim(r #>> '{shipping,street}'), '')),
          shipping_city = coalesce(nullif(btrim(a.shipping_city), ''), nullif(btrim(r #>> '{shipping,city}'), '')),
          shipping_state = coalesce(nullif(btrim(a.shipping_state), ''), nullif(btrim(r #>> '{shipping,state}'), '')),
          shipping_country = coalesce(nullif(btrim(a.shipping_country), ''), nullif(btrim(r #>> '{shipping,country}'), ''))
        where a.id = v_id;
        v_updated := v_updated + 1;
      end if;

      if v_with_contacts and jsonb_typeof(r -> 'contacts') = 'array' then
        for c in select * from jsonb_array_elements(r -> 'contacts') loop
          continue when nullif(btrim(c ->> 'name'), '') is null;
          continue when exists (select 1 from public.contacts k where k.account_id = v_id and btrim(public.sap_norm(k.full_name)) = btrim(public.sap_norm(c ->> 'name')));
          insert into public.contacts (account_id, last_name, title, phone, mobile, email, owner_id)
          values (v_id, btrim(c ->> 'name'), nullif(btrim(c ->> 'position'), ''), nullif(btrim(c ->> 'phone'), ''),
                  nullif(btrim(c ->> 'mobile'), ''), nullif(lower(btrim(c ->> 'email')), ''),
                  coalesce((select a.owner_id from public.accounts a where a.id = v_id), v_owner));
          v_contacts := v_contacts + 1;
        end loop;
      end if;
    exception when others then
      v_errors := v_errors || (v_code || ': ' || left(sqlerrm, 160));
    end;
  end loop;
  return jsonb_build_object('created', v_created, 'updated', v_updated, 'contacts', v_contacts, 'linked', v_linked, 'errors', to_jsonb(v_errors[1:10]));
end;
$$;
revoke execute on function public.sap_agent_import_customers(jsonb, uuid, jsonb) from public, anon;
grant execute on function public.sap_agent_import_customers(jsonb, uuid, jsonb) to authenticated;


-- Buscar en el maestro de clientes de SAP (ya está en el CRM): por código, NIT o nombre. Dice cuáles ya son cuentas.
create function public.sap_search_customers(p_text text, p_limit int default 100)
returns table (card_code text, name text, channel text, zone text, territory text, cost_center text, account_id uuid, account_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select c.card_code, c.name, c.channel, c.zone, c.territory, c.cost_center, a.id, a.name
  from public.sap_customers c
  left join public.accounts a on a.sap_card_code = c.card_code
  where (public.has_perm('system', 'manage_customers') or public.has_perm('system', 'customize'))
    and length(btrim(coalesce(p_text, ''))) >= 3
    and (c.card_code ilike '%' || replace(replace(btrim(p_text), '%', ''), '_', '') || '%'
      or public.sap_norm(c.name) like '%' || replace(replace(btrim(public.sap_norm(p_text)), '%', ''), '_', '') || '%')
  order by c.name, c.card_code
  limit least(greatest(coalesce(p_limit, 100), 1), 300);
$$;
revoke execute on function public.sap_search_customers(text, int) from public, anon;
grant execute on function public.sap_search_customers(text, int) to authenticated;

-- Pasar un prospecto a Cliente: ahora compara la unidad pedida con la de la sucursal de SAP y cuelga la cuenta de
-- la principal del mismo NIT.
drop function public.resolve_customer_request(uuid, boolean, text, text);
create function public.resolve_customer_request(p_request uuid, p_approve boolean, p_sap_card_code text default null, p_note text default null, p_confirm_unit boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.customer_requests%rowtype;
  v_code text := nullif(upper(trim(p_sap_card_code)), '');
  v_note text := nullif(trim(p_note), '');
  v_name text;
  v_other text;
  v_channel text;
  v_unit text;
  v_center text;
  v_root text;
  v_parent uuid;
begin
  if not public.has_perm('system', 'manage_customers') then
    raise exception 'Tu perfil no puede atender solicitudes de creación de cliente.' using errcode = '42501';
  end if;
  select * into r from public.customer_requests where id = p_request for update;
  if not found or r.status <> 'pending' then
    raise exception 'La solicitud ya fue atendida o no existe.' using errcode = '22023';
  end if;
  select a.name, coalesce(nullif(trim(a.industry), ''), 'Sin canal'), a.business_unit into v_name, v_channel, v_unit from public.accounts a where a.id = r.account_id;
  if not public.is_admin() and not public.customer_request_handler(auth.uid(), v_channel) then
    raise exception 'Las solicitudes del % las atiende otra persona.', v_channel using errcode = '42501';
  end if;
  if p_approve then
    if v_code is null then
      raise exception 'Escribe el Código SAP del cliente para pasarlo a Cliente.' using errcode = '22023';
    end if;
    select o.name into v_other from public.accounts o where o.sap_card_code = v_code and o.id <> r.account_id limit 1;
    if v_other is not null then
      raise exception 'El Código SAP % ya está en la cuenta «%»: el cliente ya existe.', v_code, v_other using errcode = '23505';
    end if;
    -- La unidad que pidió el asesor frente a la de la sucursal de SAP (por su centro de costos): si no coinciden,
    -- quien aprueba lo confirma a propósito. La cuenta queda con la unidad de SAP.
    select c.cost_center into v_center from public.sap_customers c where c.card_code = regexp_replace(v_code, '\s', '', 'g');
    if v_center is not null and public.business_unit_of(v_center) <> v_unit and not coalesce(p_confirm_unit, false) then
      raise exception 'La cuenta se pidió para % pero el Código SAP % tiene el centro de costos % (%). Revisa la sucursal o confirma el cambio de unidad.',
        v_unit, v_code, v_center, public.business_unit_of(v_center) using errcode = 'P0001';
    end if;
    -- Si el cliente ya tiene una cuenta principal con el mismo NIT, la nueva queda como su sucursal.
    v_root := regexp_replace(regexp_replace(v_code, '\s', '', 'g'), '-\d+$', '');
    if v_root <> regexp_replace(v_code, '\s', '', 'g') then
      select o.id into v_parent from public.accounts o
      where o.id <> r.account_id and regexp_replace(o.sap_card_code, '-\d+$', '') = v_root and o.parent_account_id is null
        and (exists (select 1 from public.accounts h where h.parent_account_id = o.id) or o.sap_card_code ~ '-0?1$')
      order by exists (select 1 from public.accounts h where h.parent_account_id = o.id) desc, o.sap_card_code
      limit 1;
    end if;
    update public.accounts a set account_type = 'Cliente', sap_card_code = v_code,
      parent_account_id = coalesce(a.parent_account_id, case when not exists (select 1 from public.accounts h where h.parent_account_id = a.id) then v_parent end)
    where a.id = r.account_id;
  elsif v_note is null then
    raise exception 'Escribe por qué no se crea el cliente: quien lo pidió lo va a leer.' using errcode = '22023';
  end if;
  update public.customer_requests
  set status = case when p_approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now(),
      decision_note = v_note, sap_card_code = case when p_approve then v_code end
  where id = p_request;
  insert into public.notifications (user_id, title, body, link, created_by)
  values (r.requested_by,
          case when p_approve then 'Cliente creado' else 'Solicitud de cliente no aprobada' end,
          case when p_approve then '«' || v_name || '» ya es Cliente, con el Código SAP ' || v_code || '.'
               else '«' || v_name || '» sigue como prospecto: ' || v_note end,
          '/cuentas/' || r.account_id, auth.uid());
end;
$$;
revoke execute on function public.resolve_customer_request(uuid, boolean, text, text, boolean) from public, anon;
grant execute on function public.resolve_customer_request(uuid, boolean, text, text, boolean) to authenticated;
