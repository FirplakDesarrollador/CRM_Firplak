-- Listas de precios por canal (decisión de Luis, 18 dic 2026): un asesor solo ve las listas de los canales y
-- mercados que atiende. Hasta ahora cualquiera con permiso de leer productos leía todas las listas y sus precios;
-- la app solo las ocultaba en el vistazo del producto.
--
-- Qué canales atiende alguien: los de sus territorios. Quien no tiene territorios toma los de su jefe (un
-- promotor trabaja las cuentas de su ejecutivo). Si nadie en esa línea tiene territorios, no hay restricción: es
-- la regla que ya usan los territorios para crear clientes («sin territorios, nadie tiene restricción»), y cubre
-- a la gerencia. Quien administra productos o ve todos los productos también ve todas las listas.

-- Canal y mercado que atiende el usuario actual (una fila por combinación). Vacío: sin restricción.
create function public.my_price_scopes()
returns table (market text, channel text)
language sql
stable
security definer
set search_path = ''
as $$
  with recursive line(id, depth) as (
    select auth.uid(), 0
    union all
    select p.manager_id, l.depth + 1
      from line l
      join public.profiles p on p.id = l.id
     where p.manager_id is not null and l.depth < 6
       and not exists (select 1 from public.territories t where t.user_id = l.id)
  )
  select distinct t.market, c.channel
    from line l
    join public.territories t on t.user_id = l.id
    cross join lateral unnest(t.channels) as c(channel)
$$;
revoke execute on function public.my_price_scopes() from public, anon;
grant execute on function public.my_price_scopes() to authenticated;

-- Las listas que el usuario actual puede leer. Se usa en las políticas dentro de un «in (select …)» sin
-- correlación, para que se calcule una vez por consulta y no una vez por fila.
create function public.visible_price_books()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select b.id
    from public.price_books b
   where public.has_perm('products', 'read')
     and (
       public.has_perm('products', 'edit')
       or public.has_perm('products', 'view_all')
       or not exists (select 1 from public.my_price_scopes())
       -- Lista de canal: la de un canal y mercado que atiende. La general (sin canal) es del mercado.
       or (not b.is_client_list and exists (
             select 1 from public.my_price_scopes() s
              where s.market = b.market and (b.channel is null or s.channel = b.channel)))
       -- Lista propia de un cliente: si ese cliente es de un canal y mercado que atiende.
       or (b.is_client_list and exists (
             select 1 from public.accounts a
               join public.my_price_scopes() s on s.market = public.market_of(a.market) and s.channel = a.industry
              where a.price_book_id = b.id))
     )
$$;
revoke execute on function public.visible_price_books() from public, anon;
grant execute on function public.visible_price_books() to authenticated;

drop policy "listas de precios: ver" on public.price_books;
create policy "listas de precios: ver" on public.price_books for select to authenticated
  using (id in (select public.visible_price_books()));

drop policy "precios: ver" on public.price_book_entries;
create policy "precios: ver" on public.price_book_entries for select to authenticated
  using (price_book_id in (select public.visible_price_books()));
