-- Partir una cotización aprobada en entregas parciales no pide aprobación de nuevo (pedido de Luis, 2026-12-02).
--
-- Caso: la cotización ya tiene la aprobación de descuento y el asesor la parte en entregas. Partir recalcula el total
-- línea por línea; si los productos tienen descuentos distintos, el descuento promedio de la cotización cambia por un
-- instante a mitad del reparto y la regla de aprobación lo tomaba como un cambio de descuento: rechazaba el reparto y
-- mandaba a pasar la cotización a Borrador y pedir la aprobación otra vez.
--
-- Partir (o volver a una sola entrega) deja los mismos productos, precios, descuentos y cantidades totales: solo cambia
-- en cuántas líneas y fechas se reparten. Por eso el reparto corre con la marca del flujo de aprobación, igual que
-- «separar una entrega»: no pide aprobación ni invalida la que ya había. Cambiar productos, precios, descuentos o
-- cantidades en una línea sigue pasando por la regla de siempre.
create or replace function public.split_quote_deliveries(p_quote uuid, p_parts int, p_gap_days int default 30)
returns int
language plpgsql
security invoker
set search_path = ''
as $$
declare
  q public.quotes%rowtype;
  r record;
  v_base numeric;
  v_qty numeric;
  v_first boolean;
  v_lines int;
begin
  if p_parts is null or p_parts < 1 or p_parts > 12 then
    raise exception 'Las entregas van de 1 a 12' using errcode = '22023';
  end if;
  if p_gap_days is null or p_gap_days < 1 or p_gap_days > 365 then
    raise exception 'Los días entre entregas van de 1 a 365' using errcode = '22023';
  end if;
  select * into q from public.quotes where id = p_quote;
  if not found then
    raise exception 'Cotización no encontrada';
  end if;
  if p_parts > 1 and q.delivery_date is null then
    raise exception 'Pon primero la «Entrega estimada» de la cotización: es la fecha de la primera entrega.' using errcode = '23514';
  end if;

  -- El reparto no cambia precios, descuentos ni cantidades totales: no es un cambio de lo aprobado.
  perform set_config('firplak.approval_engine', 'on', true);

  -- 1. Una sola línea por producto (mismo precio y descuento), con toda su cantidad y sin fecha propia.
  for r in
    select (array_agg(l.id order by l.sort_order, l.created_at))[1] as keep, sum(l.quantity) as quantity, count(*) as n,
           array_agg(l.id) as ids
    from public.quote_line_items l where l.quote_id = p_quote
    group by l.product_id, l.description, l.unit_price, l.discount
  loop
    if r.n > 1 then
      delete from public.quote_line_items where id = any (r.ids) and id <> r.keep;
    end if;
    update public.quote_line_items set quantity = r.quantity, delivery_date = null
      where id = r.keep and (quantity <> r.quantity or delivery_date is not null);
  end loop;
  -- Orden limpio, con espacio para las líneas de cada entrega.
  update public.quote_line_items l set sort_order = x.rn * 100
  from (select id, row_number() over (order by sort_order, created_at) rn from public.quote_line_items where quote_id = p_quote) x
  where x.id = l.id;

  -- 2. Una línea por entrega.
  if p_parts > 1 then
    for r in select * from public.quote_line_items where quote_id = p_quote order by sort_order loop
      v_base := floor(r.quantity / p_parts);
      v_first := true;
      for k in 1..p_parts loop
        v_qty := case when k < p_parts then v_base else r.quantity - v_base * (p_parts - 1) end;
        continue when v_qty <= 0;
        if v_first then
          update public.quote_line_items
            set quantity = v_qty, delivery_date = q.delivery_date + (k - 1) * p_gap_days, sort_order = r.sort_order + k
            where id = r.id;
          v_first := false;
        else
          insert into public.quote_line_items (quote_id, product_id, description, quantity, unit_price, discount, sort_order, delivery_date)
          values (r.quote_id, r.product_id, r.description, v_qty, r.unit_price, r.discount, r.sort_order + k,
                  q.delivery_date + (k - 1) * p_gap_days);
        end if;
      end loop;
    end loop;
  end if;
  perform set_config('firplak.approval_engine', 'off', true);
  select count(*) into v_lines from public.quote_line_items where quote_id = p_quote;
  return v_lines;
end;
$$;
revoke execute on function public.split_quote_deliveries(uuid, int, int) from public, anon;
grant execute on function public.split_quote_deliveries(uuid, int, int) to authenticated;
