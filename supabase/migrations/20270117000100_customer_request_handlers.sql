-- Solicitudes de creación de cliente: quién atiende las de cada canal (pedido de Luis, 2026-11-30).
--
-- Antes le llegaban a todo el que tuviera el permiso de manejar clientes. Ahora, por canal de la cuenta, se puede
-- nombrar a las personas que las atienden (p. ej. Canal B2C a su coordinadora; los demás canales a otras dos).
-- Un canal sin nadie nombrado sigue como antes: las atiende cualquiera con el permiso.

create table public.customer_request_handlers (
  channel text not null check (length(trim(channel)) > 0),
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (channel, user_id)
);
alter table public.customer_request_handlers enable row level security;
comment on table public.customer_request_handlers is
  'Quién atiende las solicitudes de creación de cliente de cada canal (accounts.industry; «Sin canal» si no tiene). Sin filas para un canal, las atiende cualquiera con el permiso manage_customers.';
create policy "encargados de solicitudes: leer" on public.customer_request_handlers for select to authenticated
  using (public.has_perm('system', 'customize') or public.has_perm('system', 'manage_customers'));
create policy "encargados de solicitudes: configurar" on public.customer_request_handlers for all to authenticated
  using (public.has_perm('system', 'customize')) with check (public.has_perm('system', 'customize'));

-- ¿Esa persona atiende las solicitudes de ese canal? Debe estar activa y tener el permiso; y, si el canal tiene
-- encargados activos nombrados, ser uno de ellos.
create function public.customer_request_handler(p_user uuid, p_channel text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
      select 1 from public.profiles p
      join public.permission_profiles pp on pp.id = p.permission_profile_id
      where p.id = p_user and p.is_active
        and (pp.is_admin or coalesce((pp.permissions -> 'system' ->> 'manage_customers')::boolean, false)))
    and (exists (select 1 from public.customer_request_handlers h where h.channel = p_channel and h.user_id = p_user)
         or not exists (select 1 from public.customer_request_handlers h
                        join public.profiles p on p.id = h.user_id and p.is_active
                        where h.channel = p_channel));
$$;
revoke execute on function public.customer_request_handler(uuid, text) from public, anon, authenticated;

-- El aviso, la lista y la decisión respetan a los encargados del canal.
create or replace function public.customer_request_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := (select a.name from public.accounts a where a.id = new.account_id);
  v_channel text := (select coalesce(nullif(trim(a.industry), ''), 'Sin canal') from public.accounts a where a.id = new.account_id);
  v_who text := (select coalesce(nullif(p.full_name, ''), p.email) from public.profiles p where p.id = new.requested_by);
begin
  insert into public.notifications (user_id, title, body, link, created_by)
  select p.id, 'Solicitud de creación de cliente', v_who || ' pide pasar a Cliente la cuenta «' || v_name || '».', '/aprobaciones#clientes', new.requested_by
  from public.profiles p
  where p.id <> new.requested_by and public.customer_request_handler(p.id, v_channel);
  return new;
end;
$$;

create or replace function public.customer_requests_pending()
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
    -- Las de su canal; la administración las ve todas.
    and (public.is_admin() or public.customer_request_handler(auth.uid(), coalesce(nullif(trim(a.industry), ''), 'Sin canal')))
  order by r.requested_at;
end;
$$;

create or replace function public.resolve_customer_request(p_request uuid, p_approve boolean, p_sap_card_code text default null, p_note text default null)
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
begin
  if not public.has_perm('system', 'manage_customers') then
    raise exception 'Tu perfil no puede atender solicitudes de creación de cliente.' using errcode = '42501';
  end if;
  select * into r from public.customer_requests where id = p_request for update;
  if not found or r.status <> 'pending' then
    raise exception 'La solicitud ya fue atendida o no existe.' using errcode = '22023';
  end if;
  select a.name, coalesce(nullif(trim(a.industry), ''), 'Sin canal') into v_name, v_channel from public.accounts a where a.id = r.account_id;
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
