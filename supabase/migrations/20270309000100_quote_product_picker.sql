-- Buscar productos del catálogo desde la cotización.
--
-- En la cotización el producto se buscaba en un desplegable de diez resultados: con referencias que tienen decenas
-- de combinaciones (color, medida) había que saber la descripción o el código exactos. Esta función alimenta un
-- buscador con filtros dentro de la cotización: devuelve, en una sola llamada, los productos que coinciden con su
-- precio en la lista de esa cotización, cuántos son y las opciones de cada filtro con su conteo.
--
--   p_term     Texto libre: las palabras pueden ir en cualquier orden y contra cualquier dato del producto
--              (nombre, nombre en inglés, referencia, familia, grupo, diseño, color, medida). Sin tildes ni mayúsculas.
--   p_filters  {"family": …, "item_group": …, "design": …, "color": …, "size": …}; lo que no venga no filtra.
--   p_only_priced  Solo los que tienen precio en la lista de la cotización (o en la del canal, cuando la cotización
--              usa la lista propia del cliente: la misma regla de `quote_line_price`).
--
-- Las opciones de cada filtro se cuentan con los demás filtros aplicados, para que al elegir un diseño solo queden
-- los colores y medidas que existen en ese diseño. Corre con los permisos de quien busca (RLS de productos y listas).

create or replace function public.quote_product_picker(
  p_quote uuid, p_term text default '', p_filters jsonb default '{}'::jsonb,
  p_only_priced boolean default true, p_limit int default 30, p_offset int default 0)
returns jsonb
language plpgsql stable security invoker
set search_path = ''
as $$
declare
  v_book uuid;
  v_account uuid;
  v_currency text;
  v_fallback uuid;
  v_term text := public.search_key(btrim(regexp_replace(coalesce(p_term, ''), '\s+', ' ', 'g')));
  v_like text;
  v_words text[];
  v_family text := nullif(p_filters ->> 'family', '');
  v_group text := nullif(p_filters ->> 'item_group', '');
  v_design text := nullif(p_filters ->> 'design', '');
  v_color text := nullif(p_filters ->> 'color', '');
  v_size text := nullif(p_filters ->> 'size', '');
  v_limit int := least(greatest(coalesce(p_limit, 30), 1), 100);
  v_offset int := greatest(coalesce(p_offset, 0), 0);
  v_result jsonb;
begin
  select q.price_book_id, q.account_id, q.currency into v_book, v_account, v_currency from public.quotes q where q.id = p_quote;
  if not found then
    return null;
  end if;
  -- Lista propia del cliente: lo que no trae toma el precio de la lista de su canal.
  if v_book is not null and v_book = (select a.price_book_id from public.accounts a where a.id = v_account) then
    v_fallback := public.channel_price_book(v_account, v_currency);
  end if;
  v_like := replace(replace(replace(v_term, '\', '\\'), '%', '\%'), '_', '\_');
  select coalesce(array_agg('%' || replace(replace(replace(w, '\', '\\'), '%', '\%'), '_', '\_') || '%'), '{}') into v_words
    from unnest(string_to_array(v_term, ' ')) w where w <> '';

  with base as (
    select p.id, p.name, p.product_code, p.family, p.item_group, p.design, p.color, p.size, p.unit, p.available_qty,
           coalesce(b.unit_price, f.unit_price) as unit_price,
           (b.unit_price is null and f.unit_price is not null) as from_channel,
           public.search_key(p.name) as nk,
           public.search_key(p.product_code) as ck,
           public.search_key(concat_ws(' ', p.name, p.name_en, p.product_code, p.family, p.item_group, p.design, p.color, p.size)) as k
    from public.products p
    left join public.price_book_entries b on b.price_book_id = v_book and b.product_id = p.id and b.is_active
    left join public.price_book_entries f on f.price_book_id = v_fallback and f.product_id = p.id and f.is_active
    where p.is_active
  ), hits as (
    select s.* from (
      select base.*,
             case when v_term = '' then 9
                  when ck = v_term then 0
                  when ck like v_like || '%' then 1
                  when nk like v_like || '%' then 2
                  when nk like all (v_words) then 3
                  when k like all (v_words) then 4
                  -- Con errores de escritura: cada palabra debe estar tal cual o parecerse a una del nombre.
                  when (select bool_and(k like '%' || replace(replace(replace(w, '\', '\\'), '%', '\%'), '_', '\_') || '%'
                                        or (length(w) >= 4 and extensions.word_similarity(w, nk) >= 0.6))
                        from unnest(string_to_array(v_term, ' ')) w where w <> '') then 5 end as rank
      from base
      where not coalesce(p_only_priced, true) or base.unit_price is not null) s
    where s.rank is not null
  ), shown as (
    select * from hits h
    where (v_family is null or h.family = v_family) and (v_group is null or h.item_group = v_group)
      and (v_design is null or h.design = v_design) and (v_color is null or h.color = v_color) and (v_size is null or h.size = v_size)
  )
  select jsonb_build_object(
    'currency', v_currency,
    'price_book', (select b.name from public.price_books b where b.id = v_book),
    'total', (select count(*) from shown),
    'rows', coalesce((select jsonb_agg(to_jsonb(r) order by r.rank, r.name, r.product_code) from (
        select s.id, s.name, s.product_code, s.family, s.design, s.color, s.size, s.unit, s.available_qty, s.unit_price, s.from_channel, s.rank
        from shown s order by s.rank, s.name, s.product_code limit v_limit offset v_offset) r), '[]'::jsonb),
    'facets', jsonb_build_object(
      'family', coalesce((select jsonb_agg(jsonb_build_object('value', x.v, 'n', x.n) order by x.n desc, x.v) from (
          select h.family v, count(*) n from hits h where h.family is not null
            and (v_group is null or h.item_group = v_group) and (v_design is null or h.design = v_design)
            and (v_color is null or h.color = v_color) and (v_size is null or h.size = v_size) group by h.family) x), '[]'::jsonb),
      'item_group', coalesce((select jsonb_agg(jsonb_build_object('value', x.v, 'n', x.n) order by x.v) from (
          select h.item_group v, count(*) n from hits h where h.item_group is not null
            and (v_family is null or h.family = v_family) and (v_design is null or h.design = v_design)
            and (v_color is null or h.color = v_color) and (v_size is null or h.size = v_size) group by h.item_group) x), '[]'::jsonb),
      'design', coalesce((select jsonb_agg(jsonb_build_object('value', x.v, 'n', x.n) order by x.v) from (
          select h.design v, count(*) n from hits h where h.design is not null
            and (v_family is null or h.family = v_family) and (v_group is null or h.item_group = v_group)
            and (v_color is null or h.color = v_color) and (v_size is null or h.size = v_size) group by h.design) x), '[]'::jsonb),
      'color', coalesce((select jsonb_agg(jsonb_build_object('value', x.v, 'n', x.n) order by x.v) from (
          select h.color v, count(*) n from hits h where h.color is not null
            and (v_family is null or h.family = v_family) and (v_group is null or h.item_group = v_group)
            and (v_design is null or h.design = v_design) and (v_size is null or h.size = v_size) group by h.color) x), '[]'::jsonb),
      'size', coalesce((select jsonb_agg(jsonb_build_object('value', x.v, 'n', x.n) order by x.v) from (
          select h.size v, count(*) n from hits h where h.size is not null
            and (v_family is null or h.family = v_family) and (v_group is null or h.item_group = v_group)
            and (v_design is null or h.design = v_design) and (v_color is null or h.color = v_color) group by h.size) x), '[]'::jsonb)))
  into v_result;
  return v_result;
end;
$$;

revoke all on function public.quote_product_picker(uuid, text, jsonb, boolean, int, int) from public, anon;
grant execute on function public.quote_product_picker(uuid, text, jsonb, boolean, int, int) to authenticated;
