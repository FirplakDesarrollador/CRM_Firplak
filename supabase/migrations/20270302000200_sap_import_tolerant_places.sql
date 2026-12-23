-- Importar clientes de SAP: los lugares mal escritos ya no detienen la importación.
--
-- Al importar un cliente cuya dirección en SAP decía departamento «Bogota», la cuenta no se creaba: «Bogota» no es un
-- departamento de la lista (es «Bogotá D.C.»). SAP no valida esos textos, así que la importación ahora los acomoda:
-- reconoce las formas usuales de Bogotá, prueba la ciudad sola (el departamento sale de ella), prueba el
-- «departamento» como ciudad, y si nada cuadra deja el lugar vacío y conserva la calle. La cuenta siempre se crea.
create function public.sap_import_place(p_country text, p_state text, p_city text, out country text, out state text, out city text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
  v_bogota constant text[] := array['bogota', 'bogotadc', 'bogotad', 'santafedebogota', 'bogotadistritocapital'];
  v_state text := nullif(btrim(p_state), '');
  v_city text := nullif(btrim(p_city), '');
  v_try text[];
  v_tries text[][];
begin
  if public.normalize_text(v_state) = any (v_bogota) then v_state := 'Bogotá D.C.'; end if;
  if public.normalize_text(v_city) = any (v_bogota) then
    v_city := (select m.city from public.co_municipalities m where m.department = 'Bogotá D.C.' limit 1);
  end if;
  -- De lo más completo a lo mínimo. El texto vacío hace de «sin dato» (un arreglo no mezcla bien los nulos).
  v_tries := array[[coalesce(v_state, ''), coalesce(v_city, '')], ['', coalesce(v_city, '')], ['', coalesce(v_state, '')], ['', '']];
  foreach v_try slice 1 in array v_tries loop
    begin
      select p.country, p.state, p.city into country, state, city
      from public.clean_place(p_country, nullif(v_try[1], ''), nullif(v_try[2], '')) p;
      return;
    exception when check_violation then
      null;
    end;
  end loop;
  -- Ni el país está en la lista: sin lugar.
  country := null; state := null; city := null;
end;
$$;
revoke execute on function public.sap_import_place(text, text, text) from public, anon, authenticated;

create or replace function public.sap_agent_import_customers(p_rows jsonb, p_request uuid default null, p_options jsonb default '{}'::jsonb)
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
  v_bill record; v_ship record;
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
      -- Lugares como en las listas del CRM; lo que SAP traiga mal escrito no detiene la importación.
      select * into v_bill from public.sap_import_place(r #>> '{billing,country}', r #>> '{billing,state}', r #>> '{billing,city}');
      select * into v_ship from public.sap_import_place(r #>> '{shipping,country}', r #>> '{shipping,state}', r #>> '{shipping,city}');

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
                nullif(btrim(r #>> '{billing,street}'), ''), v_bill.city, v_bill.state, v_bill.country,
                nullif(btrim(r #>> '{shipping,street}'), ''), v_ship.city, v_ship.state, v_ship.country,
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
          billing_city = coalesce(nullif(btrim(a.billing_city), ''), v_bill.city),
          billing_state = coalesce(nullif(btrim(a.billing_state), ''), v_bill.state),
          billing_country = coalesce(nullif(btrim(a.billing_country), ''), v_bill.country),
          shipping_street = coalesce(nullif(btrim(a.shipping_street), ''), nullif(btrim(r #>> '{shipping,street}'), '')),
          shipping_city = coalesce(nullif(btrim(a.shipping_city), ''), v_ship.city),
          shipping_state = coalesce(nullif(btrim(a.shipping_state), ''), v_ship.state),
          shipping_country = coalesce(nullif(btrim(a.shipping_country), ''), v_ship.country)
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
