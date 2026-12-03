-- Firplak CRM · Nombres de producto en nombre propio al guardar.
-- SAP trae los nombres todos en mayúscula y sin tildes:
--   «KIT LVM SIENA 48X43 BLANCO-MUEBLE POLOCK 48X43 MITTE/TAMBO» → «Kit LVM Siena 48x43 Blanco - Mueble Polock 48x43 Mitte/Tambo»,
--   «MESON COCINA ECO 150X55 … 57X40-SIN PERF GRIF» → «Mesón Cocina Eco 150x55 … 57x40 - sin Perf Grif».
-- Solo se corrige lo que llega todo en mayúscula: un nombre que alguien ya escribió con mayúsculas y
-- minúsculas se respeta tal cual.
-- Reglas: cada palabra con inicial mayúscula; «con», «sin», «de», «para», «y»… en minúscula; medidas en
-- minúscula («48x43») y la unidad separada del número («2 mm», «150 cm», «4 in»); palabras con números y
-- letras sueltas en mayúscula («M1.5»); el guion que abre una frase lleva espacios («Blanco - Mueble …») y el
-- que une códigos no («Blanco-KT-CP»); sin espacios alrededor de «/».
-- Las siglas y las palabras con tilde salen de product_name_terms, una lista cerrada que se puede ampliar:
-- lo que no está en la lista no se toca.

create table public.product_name_terms (
  term text primary key check (term = lower(btrim(term)) and term <> '' and term !~ '[\s/-]'),
  display text not null check (btrim(display) <> ''),
  created_at timestamptz not null default now()
);
alter table public.product_name_terms enable row level security;
comment on table public.product_name_terms is
  'Cómo se escribe una palabra del nombre de un producto al pasarlo a nombre propio: siglas en mayúscula (lvm → LVM) y palabras con tilde (meson → Mesón). «term» va en minúscula, como llega de SAP.';
create policy "términos de producto: leer" on public.product_name_terms for select to authenticated using (true);
create policy "términos de producto: configurar" on public.product_name_terms for all to authenticated
  using (public.has_perm('system', 'customize')) with check (public.has_perm('system', 'customize'));

insert into public.product_name_terms (term, display) values
  -- Siglas.
  ('lvm', 'LVM'), ('kt', 'KT'), ('cp', 'CP'), ('pvc', 'PVC'), ('led', 'LED'), ('mdf', 'MDF'), ('rh', 'RH'),
  ('abs', 'ABS'), ('uv', 'UV'),
  -- Palabras con tilde o eñe.
  ('meson', 'Mesón'), ('basica', 'Básica'), ('basico', 'Básico'), ('plomeria', 'Plomería'),
  ('griferia', 'Grifería'), ('sifon', 'Sifón'), ('tapon', 'Tapón'), ('valvula', 'Válvula'), ('desague', 'Desagüe'),
  ('automatico', 'Automático'), ('automatica', 'Automática'), ('electrico', 'Eléctrico'), ('electrica', 'Eléctrica'),
  ('jabon', 'Jabón'), ('cajon', 'Cajón'), ('ceramica', 'Cerámica'), ('acrilico', 'Acrílico'), ('acrilica', 'Acrílica'),
  ('marmol', 'Mármol'), ('sintetico', 'Sintético'), ('sintetica', 'Sintética'), ('plastico', 'Plástico'),
  ('plastica', 'Plástica'), ('metalico', 'Metálico'), ('metalica', 'Metálica'), ('clasico', 'Clásico'),
  ('clasica', 'Clásica'), ('rustico', 'Rústico'), ('rustica', 'Rústica'), ('linea', 'Línea'), ('division', 'División'),
  ('baston', 'Bastón'), ('angulo', 'Ángulo'), ('niquel', 'Níquel'), ('bano', 'Baño'), ('banos', 'Baños'),
  ('banera', 'Bañera'), ('pequeno', 'Pequeño'), ('pequena', 'Pequeña'), ('economico', 'Económico'),
  ('economica', 'Económica'), ('ergonomico', 'Ergonómico'), ('ergonomica', 'Ergonómica');

create function public.normalize_product_name(p_text text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_segments text[];
  v_segment text;
  v_words text[];
  v_word text;
  v_parts text[];
  v_part text;
  v_first text;
  v_display text;
  v_lead text;
  v_out text := '';
  v_seg_out text[];
  s int := 0;
  i int := 0;
  v_preps constant text[] := array['de', 'del', 'y', 'e', 'o', 'en', 'al', 'con', 'sin', 'por', 'para'];
begin
  if p_text is null then
    return null;
  end if;
  p_text := btrim(regexp_replace(p_text, '\s+', ' ', 'g'));
  -- Sin letras, o con alguna minúscula: se deja como se escribió.
  if p_text !~ '[[:alpha:]]' or p_text <> upper(p_text) then
    return p_text;
  end if;
  p_text := lower(regexp_replace(p_text, '\s*/\s*', '/', 'g'));
  v_segments := string_to_array(p_text, '-');
  foreach v_segment in array v_segments loop
    s := s + 1;
    v_segment := btrim(v_segment);
    v_words := string_to_array(v_segment, ' ');
    v_seg_out := '{}';
    foreach v_word in array v_words loop
      continue when v_word = '';
      i := i + 1;
      v_parts := '{}';
      foreach v_part in array string_to_array(v_word, '/') loop
        select t.display into v_display from public.product_name_terms t where t.term = v_part;
        if found then
          v_parts := v_parts || v_display;
        elsif v_part ~ '^[0-9]+([.,][0-9]+)?(mm|cm|in|kg|ml)$' then
          v_parts := v_parts || regexp_replace(v_part, '^([0-9.,]+)([a-z]+)$', '\1 \2');
        elsif v_part ~ '^[0-9]+([.,][0-9]+)?(x[0-9]+([.,][0-9]+)?)+(mm|cm|in)?$' then
          v_parts := v_parts || regexp_replace(v_part, '([0-9])(mm|cm|in)$', '\1 \2');
        elsif v_part ~ '[0-9]' or v_part ~ '^[[:alpha:]]$' and v_part <> all (v_preps) then
          v_parts := v_parts || upper(v_part);
        elsif v_part ~ '^(ii|iii|iv|vi|vii|viii|ix)$' then
          v_parts := v_parts || upper(v_part);
        elsif i > 1 and v_part = any (v_preps) then
          v_parts := v_parts || v_part;
        else
          v_lead := substring(v_part from '^[^[:alnum:]]*');
          v_parts := v_parts || (v_lead || upper(substr(v_part, length(v_lead) + 1, 1)) || substr(v_part, length(v_lead) + 2));
        end if;
      end loop;
      v_seg_out := v_seg_out || array_to_string(v_parts, '/');
    end loop;
    if s = 1 then
      v_out := array_to_string(v_seg_out, ' ');
    else
      -- El guion abre una frase («-MUEBLE POLOCK 48X43», «-SIN PERF GRIF») o une un código («-KT», «-M1.5»).
      v_first := coalesce(v_words[1], '');
      if position(' ' in v_segment) > 0 and v_first ~ '^[[:alpha:]]{3,}$'
         and not exists (select 1 from public.product_name_terms t where t.term = v_first and t.display = upper(t.display)) then
        v_out := v_out || ' - ' || array_to_string(v_seg_out, ' ');
      else
        v_out := v_out || '-' || array_to_string(v_seg_out, ' ');
      end if;
    end if;
  end loop;
  return v_out;
end;
$$;
-- La ejecuta el trigger con el usuario que guarda.
revoke execute on function public.normalize_product_name(text) from public, anon;
grant execute on function public.normalize_product_name(text) to authenticated;

create function public.products_normalize_name()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Un artículo sin nombre en SAP entra con su referencia como nombre: esa no se toca.
  if not new.is_demo and new.name is distinct from new.product_code
     and (tg_op = 'INSERT' or new.name is distinct from old.name) then
    new.name := public.normalize_product_name(new.name);
  end if;
  return new;
end;
$$;
revoke execute on function public.products_normalize_name() from public, anon, authenticated;

create trigger products_normalize_name before insert or update on public.products
  for each row execute function public.products_normalize_name();

-- Los productos que ya estaban cargados desde SAP.
update public.products set name = public.normalize_product_name(name)
 where not is_demo and name = upper(name) and name ~ '[[:alpha:]]' and name is distinct from product_code;
