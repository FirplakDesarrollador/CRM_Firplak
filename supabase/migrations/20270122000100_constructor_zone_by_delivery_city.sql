-- Constructores nacionales: la zona y el territorio salen de la ciudad de entrega de la cuenta (decisión de Luis, 2026-12-02).
--
-- Caso: constructoras nacionales con una sola oficina (por ejemplo en Bogotá) que construyen en varias zonas. Cada
-- asesor las atiende en su zona, porque lo que importa es visitar obras y salas de ventas, así que hay una cuenta por
-- asesor. La facturación de todas es la de la oficina (Bogotá), y con eso el CRM decía que la cuenta del asesor de la
-- Costa «le corresponde» al de Bogotá, o no dejaba al asesor guardarla.
--
-- Regla: en una cuenta del Canal Constructores del mercado Nacional que tenga departamento de entrega, la zona y el
-- control de territorio se calculan con el lugar de entrega (departamento y ciudad de entrega), no con el de
-- facturación. Así una constructora queda con «Ciudad de facturación: Bogotá» y «Ciudad de entrega: Barranquilla», y es
-- del asesor de la Costa. Las direcciones de cada obra siguen en la oportunidad. Sin lugar de entrega, y en los demás
-- canales, todo sigue igual.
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
      or v_department is distinct from v_old_department
      or v_country is distinct from coalesce(v_old ->> 'billing_country', v_old ->> 'country');
  end if;

  -- El territorio se exige a quien trabaja con territorios y no tiene permiso para modificarlo todo: un asesor no crea
  -- ni se queda con clientes fuera de lo suyo. La dirección y la administración asignan sin restricción.
  if v_changed and auth.uid() is not null and new.owner_id is not null and new.industry is not null
     and not public.has_perm(tg_table_name, 'modify_all')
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
