-- Dos permisos nuevos y la solicitud de creación de cliente (pedido de Luis, 2026-11-30).
--
--   · «Activar pedidos y enviarlos a SAP» (`activate_orders`): el asesor crea el pedido y lo deja en borrador; lo
--     activa (y con eso lo envía a SAP) quien tenga el permiso, p. ej. Servicio al cliente. Hasta hoy bastaba con
--     poder editar el pedido.
--   · «Pasar cuentas a Cliente y asignar el Código SAP» (`manage_customers`): un asesor crea la cuenta como
--     Prospecto y cotiza; cuando va a comprar, solicita su creación como cliente. Quien coordina la revisa, le
--     pone el Código SAP y la pasa a Cliente: así no se repiten clientes ni quedan sin código.

-- Los perfiles conservan lo que hoy pueden hacer: activa pedidos quien ya podía editarlos, y maneja clientes quien
-- ya podía eliminar cuentas (coordinación y gerencia). Los demás se ajustan en Configuración → Perfiles.
update public.permission_profiles pp
set permissions = jsonb_set(coalesce(pp.permissions, '{}'::jsonb), '{system}',
      coalesce(pp.permissions -> 'system', '{}'::jsonb) || jsonb_build_object(
        'activate_orders', coalesce((pp.permissions -> 'orders' ->> 'edit')::boolean, false),
        'manage_customers', coalesce((pp.permissions -> 'accounts' ->> 'delete')::boolean, false)))
where not pp.is_admin;

-- Pedidos: cambiar el estado (activar, pasar a producción, despachar…) exige el permiso. Lo único que cualquiera
-- con edición puede hacer es cancelar un borrador. Lo que corre sin usuario (tareas del sistema) no se toca.
create function public.order_activation_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or public.has_perm('system', 'activate_orders') then
    return new;
  end if;
  if (tg_op = 'INSERT' and new.status <> 'Borrador')
     or (tg_op = 'UPDATE' and new.status is distinct from old.status and not (old.status = 'Borrador' and new.status = 'Cancelado')) then
    raise exception 'Tu perfil no puede activar pedidos ni cambiar su estado. Déjalo en borrador: lo activa y lo envía a SAP quien tiene ese permiso (Servicio al cliente).'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function public.order_activation_guard() from public, anon, authenticated;
create trigger orders_activation_guard before insert or update on public.orders
  for each row execute function public.order_activation_guard();

-- Cuentas: pasar a Cliente (o sacarla de Cliente) y escribir o cambiar el Código SAP exige el permiso.
create function public.account_customer_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or public.has_perm('system', 'manage_customers') then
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
revoke execute on function public.account_customer_guard() from public, anon, authenticated;
create trigger accounts_customer_guard before insert or update on public.accounts
  for each row execute function public.account_customer_guard();

-- Solicitudes de creación de cliente.
create table public.customer_requests (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  note text,
  requested_by uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  requested_at timestamptz not null default now(),
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz,
  decision_note text,
  sap_card_code text
);
create unique index customer_requests_one_pending on public.customer_requests (account_id) where status = 'pending';
create index customer_requests_status_idx on public.customer_requests (status, requested_at desc);
alter table public.customer_requests enable row level security;
comment on table public.customer_requests is
  'Solicitudes de un asesor para que una cuenta Prospecto pase a Cliente. Las atiende quien tiene el permiso «manage_customers», con resolve_customer_request.';
-- Las ve quien ve la cuenta (RLS de cuentas) y quien maneja clientes. Solo se crean para una cuenta que se puede
-- ver y que todavía no es Cliente; se resuelven por la función.
create policy "solicitudes de cliente: leer" on public.customer_requests for select to authenticated
  using (public.has_perm('system', 'manage_customers') or exists (select 1 from public.accounts a where a.id = account_id));
create policy "solicitudes de cliente: crear" on public.customer_requests for insert to authenticated
  with check (requested_by = auth.uid() and status = 'pending' and decided_by is null and decided_at is null and sap_card_code is null
              and exists (select 1 from public.accounts a where a.id = account_id and a.account_type <> 'Cliente'));

-- Aviso a quienes manejan clientes cuando llega una solicitud.
create function public.customer_request_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := (select a.name from public.accounts a where a.id = new.account_id);
  v_who text := (select coalesce(nullif(p.full_name, ''), p.email) from public.profiles p where p.id = new.requested_by);
begin
  insert into public.notifications (user_id, title, body, link, created_by)
  select p.id, 'Solicitud de creación de cliente', v_who || ' pide pasar a Cliente la cuenta «' || v_name || '».', '/aprobaciones#clientes', new.requested_by
  from public.profiles p
  join public.permission_profiles pp on pp.id = p.permission_profile_id
  where p.is_active and p.id <> new.requested_by
    and (pp.is_admin or coalesce((pp.permissions -> 'system' ->> 'manage_customers')::boolean, false));
  return new;
end;
$$;
revoke execute on function public.customer_request_notify() from public, anon, authenticated;
create trigger customer_requests_notify after insert on public.customer_requests
  for each row execute function public.customer_request_notify();

-- Lista de solicitudes pendientes para quien las atiende, con lo que necesita para decidir sin abrir la cuenta
-- (puede que no la vea por jerarquía) y las cuentas que podrían ser la misma (mismo NIT o mismo nombre).
create function public.customer_requests_pending()
returns table (id uuid, account_id uuid, account_name text, tax_id text, market text, channel text, city text, owner_name text,
               requested_by_name text, requested_at timestamptz, note text, sap_card_code text, duplicates jsonb)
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
  select r.id, a.id, a.name, a.tax_id, a.market, a.industry, a.billing_city,
         (select coalesce(nullif(p.full_name, ''), p.email) from public.profiles p where p.id = a.owner_id),
         (select coalesce(nullif(p.full_name, ''), p.email) from public.profiles p where p.id = r.requested_by),
         r.requested_at, r.note, a.sap_card_code,
         coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'type', o.account_type, 'sap', o.sap_card_code, 'tax_id', o.tax_id) order by o.name)
                   from public.accounts o
                   where o.id <> a.id
                     and ((nullif(trim(a.tax_id), '') is not null and regexp_replace(o.tax_id, '[^0-9]', '', 'g') = regexp_replace(a.tax_id, '[^0-9]', '', 'g'))
                          or lower(trim(o.name)) = lower(trim(a.name)))), '[]'::jsonb)
  from public.customer_requests r
  join public.accounts a on a.id = r.account_id
  where r.status = 'pending'
  order by r.requested_at;
end;
$$;
revoke execute on function public.customer_requests_pending() from public, anon;
grant execute on function public.customer_requests_pending() to authenticated;

-- Atiende una solicitud: aprobarla exige el Código SAP (que no puede estar en otra cuenta) y pasa la cuenta a
-- Cliente; rechazarla exige decir por qué. Avisa a quien la pidió.
create function public.resolve_customer_request(p_request uuid, p_approve boolean, p_sap_card_code text default null, p_note text default null)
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
begin
  if not public.has_perm('system', 'manage_customers') then
    raise exception 'Tu perfil no puede atender solicitudes de creación de cliente.' using errcode = '42501';
  end if;
  select * into r from public.customer_requests where id = p_request for update;
  if not found or r.status <> 'pending' then
    raise exception 'La solicitud ya fue atendida o no existe.' using errcode = '22023';
  end if;
  select a.name into v_name from public.accounts a where a.id = r.account_id;
  if p_approve then
    if v_code is null then
      raise exception 'Escribe el Código SAP del cliente para pasarlo a Cliente.' using errcode = '22023';
    end if;
    select o.name into v_other from public.accounts o where o.sap_card_code = v_code and o.id <> r.account_id limit 1;
    if v_other is not null then
      raise exception 'El Código SAP % ya está en la cuenta «%»: el cliente ya existe.', v_code, v_other using errcode = '23505';
    end if;
    update public.accounts set account_type = 'Cliente', sap_card_code = v_code where id = r.account_id;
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
revoke execute on function public.resolve_customer_request(uuid, boolean, text, text) from public, anon;
grant execute on function public.resolve_customer_request(uuid, boolean, text, text) to authenticated;
