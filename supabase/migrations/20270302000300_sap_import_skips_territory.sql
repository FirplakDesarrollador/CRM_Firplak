-- Importar clientes de SAP: el control de territorio no aplica a lo que crea el agente.
--
-- Un cliente de SAP cuyo asesor (el de SAP) no tiene ese departamento entre sus territorios del CRM no se podía
-- importar: «queda fuera del territorio de su responsable». SAP es quien dice de quién es el cliente; la cuenta se
-- crea con ese asesor y la ficha ya muestra a quién le corresponde según los territorios.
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
     -- Lo que importa el agente viene de SAP, con el asesor que SAP le tiene: no se discute aquí.
     and not public.is_sap_agent()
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
