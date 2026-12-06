-- Firplak CRM · Productos: nombre en inglés, color y medida.
-- Los tres salen de la descripción en español, que es regular («Lavamanos Siena 48x43 Brillante Blanco»: tipo,
-- modelo, medida, color), y quedan editables a mano (decisión de Luis, 2026-12-06):
--   · nombre en inglés: palabra por palabra con un glosario propio (product_glossary) que se puede ampliar. Los
--     nombres de modelo van en el glosario tal cual; lo que no está en el glosario queda en español y la función
--     product_glossary_pending lo lista para revisar. El orden de las palabras es el del español.
--   · color: la primera seguidilla de palabras marcadas como color en el glosario («Blanco», «Granito Perla»,
--     «Soder/Mali»). En un kit sale el del primer componente.
--   · medida: la primera «48x43» de la descripción y, si no hay, la primera cifra con unidad («150 cm», «4 in»).

alter table public.products
  add column name_en text,
  add column name_en_auto boolean not null default true,
  add column color text,
  add column size text;
comment on column public.products.name_en is 'Nombre en inglés. Se arma solo con el glosario mientras nadie lo escriba a mano.';
comment on column public.products.name_en_auto is 'El nombre en inglés es el que arma el glosario (se rehace al cambiar la descripción o el glosario). Lo fija la base.';
comment on column public.products.color is 'Color del producto. Si está vacío se propone desde la descripción.';
comment on column public.products.size is 'Medida del producto («48x43», «150 cm»). Si está vacía se propone desde la descripción.';

-- Minúsculas y sin tildes: así se comparan las palabras de la descripción con las del glosario.
create function public.product_fold(p_text text)
returns text
language sql
immutable
as $$ select translate(lower(btrim(p_text)), 'áéíóúüñ', 'aeiouun') $$;
revoke execute on function public.product_fold(text) from public, anon;
grant execute on function public.product_fold(text) to authenticated;

create table public.product_glossary (
  term text primary key check (term = lower(btrim(term)) and term ~ '^[a-záéíóúüñ]+( [a-záéíóúüñ]+){0,2}$'),
  english text not null check (btrim(english) <> ''),
  is_color boolean not null default false,
  key text generated always as (translate(term, 'áéíóúüñ', 'aeiouun')) stored unique,
  created_at timestamptz not null default now()
);
alter table public.product_glossary enable row level security;
comment on table public.product_glossary is
  'Glosario de productos: cómo se dice en inglés cada palabra (o frase de hasta tres palabras) de la descripción, y si es un color. Los nombres de modelo van con el mismo texto en inglés.';
create policy "glosario de productos: leer" on public.product_glossary for select to authenticated using (true);
create policy "glosario de productos: configurar" on public.product_glossary for all to authenticated
  using (public.has_perm('system', 'customize')) with check (public.has_perm('system', 'customize'));

insert into public.product_glossary (term, english, is_color) values
  -- Tipos de producto.
  ('mueble', 'Cabinet', false), ('gabinete', 'Cabinet', false), ('lavamanos', 'Sink', false), ('lvm', 'Sink', false),
  ('lavarropas', 'Laundry Sink', false), ('lavadero', 'Laundry Sink', false), ('lavaplatos', 'Kitchen Sink', false),
  ('hidromasaje', 'Whirlpool Tub', false), ('bañera', 'Bathtub', false), ('tina', 'Tub', false), ('ducha', 'Shower', false),
  ('sanitario', 'Toilet', false), ('mesón', 'Countertop', false), ('kit', 'Kit', false), ('canastilla', 'Strainer', false),
  ('grifería', 'Faucet', false), ('espejo', 'Mirror', false), ('sifón', 'Trap', false), ('desagüe', 'Drain', false),
  ('válvula', 'Valve', false), ('tapón', 'Stopper', false),
  -- Partes, posiciones y acabados.
  ('cocina', 'Kitchen', false), ('baño', 'Bathroom', false), ('básica', 'Basic', false), ('básico', 'Basic', false),
  ('izquierda', 'Left', false), ('izquierdo', 'Left', false), ('derecha', 'Right', false), ('derecho', 'Right', false),
  ('elevado', 'Wall-Hung', false), ('piso', 'Floor', false), ('inferior', 'Base', false), ('superior', 'Upper', false),
  ('puerta', 'Door', false), ('puertas', 'Doors', false), ('cajón', 'Drawer', false), ('cajones', 'Drawers', false),
  ('canto', 'Edge', false), ('full extension', 'Full Extension', false), ('flauta', 'Washboard', false),
  ('cubierta', 'Cooktop', false), ('perf', 'Cutout', false), ('puest', 'Burner', false), ('grif', 'Faucet', false),
  ('brillante', 'Glossy', false), ('mate', 'Matte', false),
  ('con', 'with', false), ('sin', 'without', false), ('de', 'of', false), ('para', 'for', false), ('y', 'and', false),
  ('mm', 'mm', false), ('cm', 'cm', false), ('in', 'in', false),
  -- Colores y materiales que hacen de color.
  ('blanco', 'White', true), ('negro', 'Black', true), ('gris', 'Gray', true), ('beige', 'Beige', true),
  ('natural', 'Natural', true), ('perla', 'Pearl', true), ('granito', 'Granite', true),
  ('acero inoxidable', 'Stainless Steel', true),
  ('mitte', 'Mitte', true), ('tambo', 'Tambo', true), ('soder', 'Soder', true), ('mali', 'Mali', true),
  ('gracia', 'Gracia', true), ('sikuani', 'Sikuani', true),
  -- Modelos, marcas y siglas: van igual en inglés.
  ('siena', 'Siena', false), ('oslo', 'Oslo', false), ('polock', 'Polock', false), ('macao', 'Macao', false),
  ('valdez', 'Valdez', false), ('honolulu', 'Honolulu', false), ('haceb', 'Haceb', false), ('eco', 'Eco', false),
  ('life', 'Life', false), ('vive', 'Vive', false), ('kt', 'KT', false), ('cp', 'CP', false);

-- Recorre la descripción una sola vez: arma el nombre en inglés y encuentra el color. Las frases del glosario
-- (hasta tres palabras separadas por un espacio) ganan sobre las palabras sueltas.
create function public.product_parse(p_name text, out name_en text, out color text)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_terms jsonb;
  v_tok text[] := '{}';
  v_m text[];
  v_n int;
  i int := 1;
  k int;
  v_cand text;
  v_hit jsonb;
  v_src text;
  v_out text := '';
  v_color text := '';
  v_state int := 0;  -- 0: aún sin color · 1: dentro de la seguidilla de color · 2: color cerrado
  v_sep text := '';
begin
  if p_name is null or btrim(p_name) = '' then return; end if;
  select coalesce(jsonb_object_agg(g.key, jsonb_build_object('en', g.english, 'c', g.is_color)), '{}'::jsonb)
    into v_terms from public.product_glossary g;
  for v_m in select regexp_matches(btrim(p_name), '([^\s/-]+|[\s/-]+)', 'g') loop
    v_tok := v_tok || v_m[1];
  end loop;
  v_n := coalesce(array_length(v_tok, 1), 0);
  while i <= v_n loop
    v_hit := null;
    if v_tok[i] ~ '^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+$' then
      for k in reverse 3..1 loop
        exit when v_hit is not null;
        continue when i + 2 * (k - 1) > v_n;
        v_src := v_tok[i];
        for j in 1..k - 1 loop
          if v_tok[i + 2 * j - 1] = ' ' and v_tok[i + 2 * j] ~ '^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+$' then
            v_src := v_src || ' ' || v_tok[i + 2 * j];
          else
            v_src := null;
          end if;
        end loop;
        continue when v_src is null;
        v_cand := public.product_fold(v_src);
        if v_terms ? v_cand then
          v_hit := v_terms -> v_cand;
          i := i + 2 * (k - 1);
        end if;
      end loop;
    end if;
    if v_hit is not null then
      v_out := v_out || (v_hit ->> 'en');
      if (v_hit ->> 'c')::boolean and v_state < 2 then
        v_color := v_color || case when v_state = 1 then v_sep else '' end || v_src;
        v_state := 1;
      elsif v_state = 1 then
        v_state := 2;
      end if;
      v_sep := '';
    else
      v_out := v_out || v_tok[i];
      if v_state = 1 then
        -- Un espacio o una barra entre dos colores no corta la seguidilla; cualquier otra cosa sí.
        if v_tok[i] in (' ', '/') and v_sep = '' then v_sep := v_tok[i]; else v_state := 2; end if;
      end if;
    end if;
    i := i + 1;
  end loop;
  name_en := v_out;
  color := nullif(v_color, '');
end;
$$;
revoke execute on function public.product_parse(text) from public, anon;
grant execute on function public.product_parse(text) to authenticated;

create function public.product_size_from_name(p_name text)
returns text
language sql
immutable
as $$
  select coalesce(
    lower(regexp_replace(substring(p_name from '(?i)\m\d+(?:[.,]\d+)?(?:\s?x\s?\d+(?:[.,]\d+)?)+'), '\s', '', 'g')),
    lower(substring(p_name from '(?i)\m\d+(?:[.,]\d+)?\s?(?:cm|mm|in|m)\M')))
$$;
revoke execute on function public.product_size_from_name(text) from public, anon;
grant execute on function public.product_size_from_name(text) to authenticated;

-- Al guardar: lo que está vacío se propone desde la descripción, y lo que la base había propuesto se rehace si
-- la descripción cambia. Lo que alguien escribió a mano se respeta.
create function public.products_text_derived()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_new record;
  v_old record;
  v_size text;
begin
  select * into v_new from public.product_parse(new.name);
  v_size := public.product_size_from_name(new.name);
  if nullif(btrim(new.name_en), '') is null
     or (tg_op = 'UPDATE' and old.name_en_auto and new.name_en is not distinct from old.name_en) then
    new.name_en := v_new.name_en;
  end if;
  new.name_en := btrim(new.name_en);
  new.name_en_auto := new.name_en is not distinct from v_new.name_en;
  new.color := nullif(btrim(new.color), '');
  new.size := nullif(btrim(new.size), '');
  if tg_op = 'UPDATE' and new.name is distinct from old.name then
    select * into v_old from public.product_parse(old.name);
    if new.color is not distinct from old.color and old.color is not distinct from v_old.color then new.color := null; end if;
    if new.size is not distinct from old.size and old.size is not distinct from public.product_size_from_name(old.name) then new.size := null; end if;
  end if;
  new.color := coalesce(new.color, v_new.color);
  new.size := coalesce(new.size, v_size);
  return new;
end;
$$;
revoke execute on function public.products_text_derived() from public, anon, authenticated;

-- Corre después de products_normalize_name (los disparadores van en orden alfabético).
create trigger products_text_derived before insert or update on public.products
  for each row execute function public.products_text_derived();

-- Al cambiar el glosario se rehacen los nombres en inglés que arma la base y se llenan los colores vacíos.
create function public.product_glossary_refresh()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.products p set name_en = null
   where p.name_en_auto and p.name_en is distinct from (select x.name_en from public.product_parse(p.name) x);
  update public.products p set color = null
   where p.color is null and (select x.color from public.product_parse(p.name) x) is not null;
  return null;
end;
$$;
revoke execute on function public.product_glossary_refresh() from public, anon, authenticated;
create trigger product_glossary_refresh after insert or update or delete on public.product_glossary
  for each statement execute function public.product_glossary_refresh();

-- Palabras de las descripciones que no están en el glosario (ni sueltas ni dentro de una frase), con cuántos
-- productos las usan: son las que quedan en español en el nombre en inglés.
create function public.product_glossary_pending()
returns table (word text, products bigint)
language sql
stable
set search_path = ''
as $$
  with known as (
    select distinct w from public.product_glossary g, regexp_split_to_table(g.key, ' ') w
  ), words as (
    select distinct p.id, public.product_fold(t) w
      from public.products p, regexp_split_to_table(p.name, '[\s/-]+') t
     where t ~ '^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{2,}$'
  )
  select w.w, count(*) from words w where not exists (select 1 from known k where k.w = w.w)
   group by w.w order by count(*) desc, w.w
$$;
revoke execute on function public.product_glossary_pending() from public, anon;
grant execute on function public.product_glossary_pending() to authenticated;

-- Los productos que ya estaban cargados.
update public.products set name_en = null;
