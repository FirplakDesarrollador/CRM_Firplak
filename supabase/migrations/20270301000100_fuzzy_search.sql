-- Búsqueda de las listas tolerante a errores de escritura.
-- Un asesor escribió «Fonttana» en una oportunidad y al buscar «Fontana» no aparecía: la lista solo encontraba
-- el texto exacto. Esta función devuelve los registros cuyo nombre se parece a lo buscado (trigramas, sin
-- distinguir tildes ni mayúsculas); la aplicación los suma a las coincidencias exactas de siempre.
-- Corre con los permisos de quien busca: la RLS de cada tabla decide qué ve.

create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;
grant usage on schema extensions to authenticated;
-- Las funciones nuevas nacen sin permiso de ejecución para todos (privilegios por defecto del proyecto).
grant execute on function extensions.word_similarity(text, text) to authenticated;

-- Texto para comparar: minúsculas y sin tildes. Sin «set search_path» para que se pueda incrustar en la consulta.
create or replace function public.search_key(p_text text)
returns text language sql immutable
as $$ select translate(lower(coalesce(p_text, '')), 'áéíóúüñàèìòù', 'aeiouunaeiou') $$;

create or replace function public.fuzzy_search_ids(p_object text, p_term text, p_limit int default 60)
returns setof uuid
language plpgsql stable security invoker
set search_path = public, extensions
as $$
declare
  v_term text := public.search_key(btrim(p_term));
  v_cols text[];
  v_score text;
begin
  -- Con menos de cuatro letras casi todo «se parece»: ahí basta la coincidencia exacta.
  if length(v_term) < 4 then return; end if;
  -- Solo los nombres: en un NIT, un código o un número de documento un parecido sería un error.
  v_cols := case p_object
    when 'accounts' then array['name']
    when 'contacts' then array['full_name']
    when 'opportunities' then array['name']
    when 'quotes' then array['name']
    when 'orders' then array['name']
    when 'leads' then array['full_name', 'company']
    when 'products' then array['name']
    when 'cases' then array['subject']
    when 'campaigns' then array['name']
    when 'activities' then array['subject']
    else null end;
  if v_cols is null then return; end if;
  select 'greatest(' || string_agg(format('extensions.word_similarity($1, public.search_key(%I))', c), ', ') || ')' into v_score from unnest(v_cols) c;
  return query execute format(
    'select id from (select id, %s as score from public.%I) s where score >= 0.5 order by score desc, id limit $2', v_score, p_object)
    using v_term, least(greatest(coalesce(p_limit, 60), 1), 200);
end;
$$;

revoke all on function public.search_key(text) from public, anon;
revoke all on function public.fuzzy_search_ids(text, text, int) from public, anon;
grant execute on function public.search_key(text) to authenticated;
grant execute on function public.fuzzy_search_ids(text, text, int) to authenticated;
