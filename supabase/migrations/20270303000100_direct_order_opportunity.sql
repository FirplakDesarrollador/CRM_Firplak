-- Pedido directo: crea su oportunidad (decisiones de Luis, 2026-12-23).
--
-- Una cotización sin oportunidad ya crea la suya. Un pedido directo (sin cotización) quedaba suelto: no aparecía en el
-- embudo ni contaba como negocio del asesor. Ahora:
--   · Dónde aplica: Canal Constructores (nacional e internacional) y Canal Distribución internacional. No aplica en
--     Distribución nacional ni en B2C, donde el pedido directo es la reposición de siempre y llenaría el embudo de
--     «negocios» que nunca estuvieron en disputa.
--   · Desde el borrador: al guardar el pedido sin oportunidad nace una abierta, con el nombre del pedido, la cuenta, el
--     asesor y la obra del pedido, en la etapa de negociación del embudo de su canal (o en la primera abierta).
--   · Mientras el pedido es borrador, la oportunidad sigue su valor (el neto del pedido) y su fecha de entrega.
--   · Al activar el pedido, la oportunidad queda Ganada ese día.
--   · Si el asesor eligió una oportunidad, se respeta: no se crea otra ni se toca su valor.
-- Un pedido cancelado ya avisa al asesor y a su jefe; la oportunidad la cierra el asesor.

alter table public.orders add column opportunity_auto boolean not null default false;
comment on column public.orders.opportunity_auto is 'La oportunidad la creó el pedido (pedido directo): sigue su valor y se gana al activarlo.';

-- ¿A este pedido directo le toca oportunidad propia?
create function public.direct_order_needs_opportunity(p_account uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select a.industry = 'Canal Constructores'
                          or (public.market_of(a.market) = 'Internacional' and a.industry = 'Canal Distribución')
                   from public.accounts a where a.id = p_account), false);
$$;
revoke execute on function public.direct_order_needs_opportunity(uuid) from public, anon, authenticated;

-- Corre al final de los disparadores «before» del pedido (orden alfabético): ya tiene propietario y obra.
create function public.order_direct_opportunity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pipeline uuid;
  v_stage uuid;
  v_today constant date := (now() at time zone 'America/Bogota')::date;
begin
  if new.opportunity_id is not null or new.quote_id is not null or new.account_id is null or new.is_demo
     or new.status is distinct from 'Borrador' or not public.direct_order_needs_opportunity(new.account_id) then
    return new;
  end if;
  v_pipeline := public.channel_pipeline(new.account_id);
  select s.id into v_stage from public.pipeline_stages s
  where s.pipeline_id = v_pipeline and s.category = 'open'
  order by (s.stage_role = 'negociacion') desc nulls last, s.sort_order
  limit 1;
  -- Sin embudo para su canal no hay dónde ponerla: el pedido se guarda igual.
  if v_stage is null then
    return new;
  end if;
  insert into public.opportunities (name, account_id, contact_id, owner_id, stage_id, pipeline_id, amount, close_date,
                                    estimated_delivery_date, project_segment, sale_type, delivery_address, delivery_city)
  values (new.name, new.account_id, new.contact_id, coalesce(new.owner_id, auth.uid()), v_stage, v_pipeline, 0,
          greatest(coalesce(new.order_date, v_today), v_today),
          new.requested_delivery_date, new.project_segment, new.sale_type, new.shipping_address, new.delivery_city)
  returning id into new.opportunity_id;
  new.opportunity_auto := true;
  return new;
end;
$$;
revoke execute on function public.order_direct_opportunity() from public, anon, authenticated;
create trigger orders_y_direct_opportunity before insert on public.orders
  for each row execute function public.order_direct_opportunity();

-- La oportunidad que creó el pedido sigue su valor y su entrega mientras esté abierta, y se gana al activarlo.
create function public.order_moves_its_opportunity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_opp record;
begin
  if not new.opportunity_auto or new.opportunity_id is null then
    return null;
  end if;
  select o.id, o.currency, o.is_closed, o.pipeline_id into v_opp from public.opportunities o where o.id = new.opportunity_id;
  if not found or v_opp.is_closed then
    return null;
  end if;
  -- Con cotizaciones de por medio, el valor es el de sus partes: ya no manda el pedido.
  if not exists (select 1 from public.quotes q where q.opportunity_id = v_opp.id and not (q.status = 'Borrador' and q.net_total = 0)) then
    if v_opp.currency = 'COP' then
      update public.opportunities set amount = new.net_total where id = v_opp.id and amount is distinct from new.net_total;
    else
      update public.opportunities set foreign_amount = new.net_total where id = v_opp.id and foreign_amount is distinct from new.net_total;
    end if;
  end if;
  if new.requested_delivery_date is distinct from old.requested_delivery_date and new.requested_delivery_date is not null then
    update public.opportunities set estimated_delivery_date = new.requested_delivery_date where id = v_opp.id;
  end if;
  if old.status = 'Borrador' and new.status not in ('Borrador', 'Cancelado') then
    update public.opportunities set stage_id = public.won_stage_of(v_opp.pipeline_id)
    where id = v_opp.id and public.won_stage_of(v_opp.pipeline_id) is not null;
  end if;
  return null;
end;
$$;
revoke execute on function public.order_moves_its_opportunity() from public, anon, authenticated;
create trigger orders_move_their_opportunity after update of net_total, requested_delivery_date, status on public.orders
  for each row execute function public.order_moves_its_opportunity();
