-- Búsqueda ordenada por cercanía.
--
-- Las listas y los buscadores encontraban lo buscado, pero lo mostraban en el orden habitual de la lista (por
-- nombre o por fecha): al buscar una cuenta, la que más se parecía podía quedar lejos. Esta función devuelve los
-- registros que coinciden, del más parecido al menos parecido:
--   0  el texto es exactamente el nombre, o exactamente un código, NIT, número o correo
--   1  el nombre empieza por el texto
--   2  un código o dato empieza por el texto
--   3  una palabra del nombre empieza por el texto
--   4  el nombre contiene el texto
--   5  el nombre contiene todas las palabras, en cualquier orden
--   6  otro dato contiene el texto
--   7  el nombre se parece (errores de escritura; desde cuatro letras, igual que `fuzzy_search_ids`)
-- En empate va primero el nombre más corto (el más cercano a lo escrito) y luego el más reciente.
-- No distingue tildes ni mayúsculas. Corre con los permisos de quien busca: la RLS de cada tabla decide qué ve.
-- Las columnas son las de `searchColumns` de cada objeto (src/lib/objects): si cambian allá, cambian aquí.

create or replace function public.search_ranked(p_object text, p_term text, p_limit int default 200)
returns table (id uuid, rank int)
language plpgsql stable security invoker
set search_path = public, extensions
as $$
declare
  v_term text := public.search_key(btrim(regexp_replace(coalesce(p_term, ''), '\s+', ' ', 'g')));
  v_like text;
  v_words text[];
  v_names text[];
  v_others text[];
  v_all text[];
  v_exact text; v_name_prefix text; v_other_prefix text; v_word text; v_contains text; v_all_words text; v_other_contains text; v_fuzzy text; v_score text;
begin
  if v_term = '' then return; end if;
  case p_object
    when 'accounts' then v_names := array['name']; v_others := array['account_number', 'tax_id', 'sap_card_code', 'billing_city', 'email'];
    when 'contacts' then v_names := array['full_name']; v_others := array['email', 'phone', 'mobile', 'title'];
    when 'opportunities' then v_names := array['name']; v_others := array['next_step'];
    when 'quotes' then v_names := array['name']; v_others := array['quote_number'];
    when 'orders' then v_names := array['name']; v_others := array['order_number', 'customer_po'];
    when 'leads' then v_names := array['full_name', 'company']; v_others := array['email', 'mobile', 'city'];
    when 'products' then v_names := array['name']; v_others := array['name_en', 'product_code', 'family', 'plant', 'item_group', 'design', 'color', 'size'];
    when 'cases' then v_names := array['subject']; v_others := array['case_number', 'description'];
    when 'campaigns' then v_names := array['name']; v_others := array['campaign_type'];
    when 'activities' then v_names := array['subject']; v_others := array['description', 'location'];
    else return;
  end case;
  v_all := v_names || v_others;
  -- El texto va dentro de un LIKE: sus comodines se escriben como texto.
  v_like := replace(replace(replace(v_term, '\', '\\'), '%', '\%'), '_', '\_');
  select array_agg('%' || replace(replace(replace(w, '\', '\\'), '%', '\%'), '_', '\_') || '%') into v_words
    from unnest(string_to_array(v_term, ' ')) w where w <> '';

  select string_agg(format('public.search_key(%I::text) = $1', c), ' or ') into v_exact from unnest(v_all) c;
  select string_agg(format('public.search_key(%I) like $2', c), ' or ') into v_name_prefix from unnest(v_names) c;
  select string_agg(format('public.search_key(%I::text) like $2', c), ' or ') into v_other_prefix from unnest(v_others) c;
  select string_agg(format('('' '' || public.search_key(%I)) like $3', c), ' or ') into v_word from unnest(v_names) c;
  select string_agg(format('public.search_key(%I) like $4', c), ' or ') into v_contains from unnest(v_names) c;
  select string_agg(format('public.search_key(%I) like all ($5)', c), ' or ') into v_all_words from unnest(v_names) c;
  select string_agg(format('public.search_key(%I::text) like $4', c), ' or ') into v_other_contains from unnest(v_others) c;
  select 'greatest(' || string_agg(format('extensions.word_similarity($1, public.search_key(%I))', c), ', ') || ')' into v_score from unnest(v_names) c;
  -- Con menos de cuatro letras casi todo «se parece»: ahí no se buscan parecidos.
  v_fuzzy := case when length(v_term) >= 4 then v_score || ' >= 0.5' else 'false' end;

  return query execute format(
    'select s.id, s.rank from (
       select t.id, t.created_at, length(t.%1$I) as len,
              case when %2$s then 0 when %3$s then 1 when %4$s then 2 when %5$s then 3 when %6$s then 4
                   when %7$s then 5 when %8$s then 6 when %9$s then 7 end as rank,
              %10$s as score
       from public.%11$I t) s
     where s.rank is not null
     order by s.rank, case when s.rank = 7 then -s.score else 0 end, s.len, s.created_at desc, s.id
     limit $6',
    v_names[1], v_exact, v_name_prefix, v_other_prefix, v_word, v_contains,
    case when array_length(v_words, 1) > 1 then v_all_words else 'false' end,
    v_other_contains, v_fuzzy, case when length(v_term) >= 4 then v_score else '0' end, p_object)
    using v_term, v_like || '%', '% ' || v_like || '%', '%' || v_like || '%', v_words, least(greatest(coalesce(p_limit, 200), 1), 200);
end;
$$;

revoke all on function public.search_ranked(text, text, int) from public, anon;
grant execute on function public.search_ranked(text, text, int) to authenticated;

-- El buscador general (arriba, en toda la aplicación) usa el mismo orden: dentro de cada tipo de registro,
-- primero lo más parecido. Antes iba por nombre o por fecha. Los prospectos ya convertidos siguen sin salir.
create or replace function public.global_search(p_query text, p_limit int default 8)
returns table (object text, id uuid, title text, subtitle text)
language sql
stable
security invoker
set search_path = ''
as $$
  (select 'accounts'::text, a.id, a.name, concat_ws(' · ', a.account_type, a.billing_city)
     from public.search_ranked('accounts', p_query, p_limit) with ordinality r(id, rank, pos)
     join public.accounts a on a.id = r.id
     order by r.pos limit p_limit)
  union all
  (select 'contacts'::text, c.id, c.full_name, concat_ws(' · ', c.title, c.email)
     from public.search_ranked('contacts', p_query, p_limit) with ordinality r(id, rank, pos)
     join public.contacts c on c.id = r.id
     order by r.pos limit p_limit)
  union all
  (select 'leads'::text, l.id, l.full_name, concat_ws(' · ', l.company, l.status)
     from public.search_ranked('leads', p_query, 200) with ordinality r(id, rank, pos)
     join public.leads l on l.id = r.id
     where not l.is_converted
     order by r.pos limit p_limit)
  union all
  (select 'opportunities'::text, o.id, o.name, concat_ws(' · ', s.name, o.close_date::text)
     from public.search_ranked('opportunities', p_query, p_limit) with ordinality r(id, rank, pos)
     join public.opportunities o on o.id = r.id
     join public.pipeline_stages s on s.id = o.stage_id
     order by r.pos limit p_limit)
  union all
  (select 'quotes'::text, x.id, x.name, concat_ws(' · ', x.quote_number, x.status)
     from public.search_ranked('quotes', p_query, p_limit) with ordinality r(id, rank, pos)
     join public.quotes x on x.id = r.id
     order by r.pos limit p_limit)
  union all
  (select 'orders'::text, x.id, x.name, concat_ws(' · ', x.order_number, x.status)
     from public.search_ranked('orders', p_query, p_limit) with ordinality r(id, rank, pos)
     join public.orders x on x.id = r.id
     order by r.pos limit p_limit)
  union all
  (select 'cases'::text, c.id, c.subject, concat_ws(' · ', c.case_number, c.status)
     from public.search_ranked('cases', p_query, p_limit) with ordinality r(id, rank, pos)
     join public.cases c on c.id = r.id
     order by r.pos limit p_limit)
  union all
  (select 'products'::text, p.id, p.name, concat_ws(' · ', p.product_code, p.family)
     from public.search_ranked('products', p_query, p_limit) with ordinality r(id, rank, pos)
     join public.products p on p.id = r.id
     order by r.pos limit p_limit);
$$;

revoke all on function public.global_search(text, int) from public, anon;
grant execute on function public.global_search(text, int) to authenticated;
