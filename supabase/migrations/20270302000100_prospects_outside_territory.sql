-- Prospectos fuera del territorio (pedido de Luis, 2026-12-23): un asesor encuentra un negocio en una zona que no es
-- la suya y el CRM no lo dejaba ni registrarlo. Ahora el control de territorio no aplica a los prospectos (la lista de
-- prospectos y las cuentas de tipo «Prospecto»): cualquiera los crea donde sea. El control sigue en lo demás: un asesor
-- no cambia a otro tipo una cuenta fuera de lo suyo, ni se lleva un cliente de otra zona.
--
-- El paso a Cliente ya pasa por una solicitud que atiende quien maneja los clientes. Esa lista ahora dice si la cuenta
-- queda fuera del territorio de su responsable y a quién le corresponde, para reasignarla al aprobar.
create or replace function public.place_and_territory()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v jsonb := to_jsonb(new);
  v_old jsonb;
  -- Lugar de entrega de un constructor nacional (solo las cuentas tienen estos campos).
  v_by_delivery boolean := v ->> 'industry' = 'Canal Constructores' and coalesce(nullif(v ->> 'market', ''), 'Nacional') = 'Nacional'
    and nullif(trim(v ->> 'shipping_state'), '') is not null;
  v_department text := case when v_by_delivery then v ->> 'shipping_state' else coalesce(v ->> 'billing_state', v ->> 'state') end;
  v_city text := case when v_by_delivery then v ->> 'shipping_city' else coalesce(v ->> 'billing_city', v ->> 'city') end;
  v_country text := coalesce(v ->> 'billing_country', v ->> 'country');
  v_old_department text;
  v_changed boolean := tg_op = 'INSERT';
  -- Un prospecto (de la lista de prospectos, o una cuenta de tipo «Prospecto») no tiene control de territorio.
  v_prospect boolean := tg_table_name = 'leads' or v ->> 'account_type' = 'Prospecto';
begin
  if tg_op = 'UPDATE' then
    v_old := to_jsonb(old);
    v_old_department := case when v_old ->> 'industry' = 'Canal Constructores' and coalesce(nullif(v_old ->> 'market', ''), 'Nacional') = 'Nacional'
        and nullif(trim(v_old ->> 'shipping_state'), '') is not null
      then v_old ->> 'shipping_state' else coalesce(v_old ->> 'billing_state', v_old ->> 'state') end;
  end if;

  -- En el exterior la zona es el país; en Colombia, si viene vacía, sale del departamento y la ciudad. Al poner o
  -- cambiar el lugar de entrega de un constructor, la zona lo sigue (salvo que en el mismo cambio se haya puesto otra).
  if new.market = 'Internacional' then
    new.zone := null;
  elsif new.zone is null and v_department is not null then
    new.zone := public.zone_for_place(v_department, v_city);
  elsif tg_op = 'UPDATE' and v_by_delivery and new.zone is not distinct from old.zone
        and (v_department is distinct from v_old_department or v ->> 'shipping_city' is distinct from v_old ->> 'shipping_city') then
    new.zone := coalesce(public.zone_for_place(v_department, v_city), new.zone);
  end if;

  if tg_op = 'UPDATE' then
    v_changed := new.owner_id is distinct from old.owner_id or new.industry is distinct from old.industry
      or new.market is distinct from old.market or new.zone is distinct from old.zone
      or v ->> 'account_type' is distinct from v_old ->> 'account_type'
      or v_department is distinct from v_old_department
      or v_country is distinct from coalesce(v_old ->> 'billing_country', v_old ->> 'country');
  end if;

  -- El territorio se exige a quien trabaja con territorios y no tiene permiso para modificarlo todo: un asesor no se
  -- queda con clientes fuera de lo suyo. Los prospectos quedan libres. La dirección y la administración asignan sin
  -- restricción.
  if v_changed and not v_prospect and auth.uid() is not null and new.owner_id is not null and new.industry is not null
     and not public.has_perm(tg_table_name, 'modify_all')
     -- Quien atiende las solicitudes de cliente pasa la cuenta a Cliente aunque esté fuera: la lista le avisa.
     and not public.has_perm('system', 'manage_customers')
     and exists (select 1 from public.territories t where t.user_id = new.owner_id)
     and not exists (
       select 1 from public.territories t
       where t.user_id = new.owner_id and public.territory_matches(t, new.industry, new.market, new.zone, v_department, v_country)) then
    raise exception 'Este registro queda fuera del territorio de su responsable (% · % · %). Si le corresponde, pide a administración que lo agregue en Configuración → Territorios.',
      new.industry, coalesce(nullif(new.market, ''), 'Nacional'),
      coalesce(case when new.market = 'Internacional' then v_country else coalesce(new.zone, v_department) end, 'sin zona')
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function public.place_and_territory() from public, anon, authenticated;

-- Cambia lo que devuelve, así que se recrea.
drop function public.customer_requests_pending();
create function public.customer_requests_pending()
returns table (id uuid, account_id uuid, account_name text, tax_id text, market text, channel text, city text, owner_name text,
               requested_by_name text, requested_at timestamptz, note text, sap_card_code text, duplicates jsonb,
               out_of_territory boolean, territory_owner_names text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.has_perm('system', 'manage_customers') then
    return;
  end if;
  return query
  with pending as (
    select r.id as request_id, r.requested_by, r.requested_at, r.note, a.*,
           -- El mismo lugar que mira el control de territorio: la entrega en un constructor nacional, si no la facturación.
           case when a.industry = 'Canal Constructores' and coalesce(nullif(a.market, ''), 'Nacional') = 'Nacional'
                  and nullif(trim(a.shipping_state), '') is not null
                then a.shipping_state else a.billing_state end as place_department
    from public.customer_requests r
    join public.accounts a on a.id = r.account_id
    where r.status = 'pending'
      -- Las de su canal; la administración las ve todas.
      and (public.is_admin() or public.customer_request_handler(auth.uid(), coalesce(nullif(trim(a.industry), ''), 'Sin canal')))
  )
  select a.request_id, a.id, a.name, a.tax_id, a.market, a.industry, a.billing_city,
         (select coalesce(nullif(p.full_name, ''), p.email) from public.profiles p where p.id = a.owner_id),
         (select coalesce(nullif(p.full_name, ''), p.email) from public.profiles p where p.id = a.requested_by),
         a.requested_at, a.note, a.sap_card_code,
         coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'type', o.account_type, 'sap', o.sap_card_code, 'tax_id', o.tax_id) order by o.name)
                   from public.accounts o
                   where o.id <> a.id
                     and ((nullif(trim(a.tax_id), '') is not null and regexp_replace(o.tax_id, '[^0-9]', '', 'g') = regexp_replace(a.tax_id, '[^0-9]', '', 'g'))
                          or lower(trim(o.name)) = lower(trim(a.name)))), '[]'::jsonb),
         -- Fuera del territorio: su responsable trabaja con territorios y ninguno cubre esta cuenta.
         (a.industry is not null and a.owner_id is not null
            and exists (select 1 from public.territories t where t.user_id = a.owner_id)
            and not exists (select 1 from public.territories t where t.user_id = a.owner_id
                              and public.territory_matches(t, a.industry, a.market, a.zone, a.place_department, a.billing_country))),
         (select string_agg(o.full_name, ', ') from public.territory_owners(a.industry, a.market, a.zone, a.place_department, a.billing_country) o
          where o.user_id is distinct from a.owner_id)
  from pending a
  order by a.requested_at;
end;
$$;
revoke execute on function public.customer_requests_pending() from public, anon;
grant execute on function public.customer_requests_pending() to authenticated;
