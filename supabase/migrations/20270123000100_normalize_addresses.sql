-- Firplak CRM · Direcciones en nombre propio al guardar.
-- Una dirección escrita toda en mayúscula o toda en minúscula se guarda en nombre propio:
--   «CL 48 A 49 12 BRR LA PLAZUELA» → «Cl 48 A 49 12 Brr La Plazuela»,
--   «calle 80 # 10-20 torre b» → «Calle 80 # 10-20 Torre B».
-- Si ya trae mayúsculas y minúsculas mezcladas se respeta tal cual («Torre AR», «CC Santafé»): quien la
-- escribió con cuidado no pierde nada.
-- Reglas: letras sueltas en mayúscula (la «A» de «48 A»), salvo la «y»; palabras con números en mayúscula
-- («12B», «CL31»), salvo ordinales («2do»); siglas de nomenclatura en mayúscula (CC, KM, PH, S/N);
-- números romanos en mayúscula; «de», «del», «con», «en»… en minúscula, y los artículos detrás de ellas.
-- Aplica a: dirección de facturación y de entrega de la cuenta, dirección del contacto y del prospecto,
-- puntos de entrega (dirección y ciudad) y dirección de la obra de la oportunidad. Las direcciones de
-- cotizaciones y pedidos se arman a partir de estas, así que no llevan regla propia.
-- Solo al crear o al cambiar el campo: lo que ya está guardado no se toca.

create or replace function public.normalize_address(p_text text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_out text[] := '{}';
  v_word text;
  v_part text;
  v_parts text[];
  v_lead text;
  v_prev text;
  i int := 0;
  v_preps constant text[] := array['de', 'del', 'y', 'en', 'al', 'con', 'por', 'para', 'entre'];
  v_articles constant text[] := array['el', 'la', 'los', 'las'];
  v_upper constant text[] := array['cc', 'km', 'ph', 's/n'];
begin
  if p_text is null then
    return null;
  end if;
  p_text := btrim(p_text);
  -- Sin letras, o con mayúsculas y minúsculas mezcladas: se deja como se escribió.
  if p_text !~ '[[:alpha:]]' or (p_text <> upper(p_text) and p_text <> lower(p_text)) then
    return p_text;
  end if;
  foreach v_word in array string_to_array(lower(regexp_replace(p_text, '\s+', ' ', 'g')), ' ') loop
    i := i + 1;
    if v_word = any (v_upper) then
      v_out := v_out || upper(v_word);
    elsif i > 1 and v_word = any (v_preps) then
      v_out := v_out || v_word;
    elsif i > 1 and v_word = any (v_articles) and v_prev = any (v_preps) then
      v_out := v_out || v_word;
    elsif v_word ~ '^[0-9]+(er|ero|era|do|da|ro|ra|to|ta|mo|ma|vo|va|no|na)$' then
      v_out := v_out || v_word;
    elsif v_word ~ '[0-9]' or v_word ~ '^[[:alpha:]]$' then
      v_out := v_out || upper(v_word);
    elsif v_word ~ '^(ii|iii|iv|vi|vii|viii|ix|xi|xii|xiii|xiv|xv)$' then
      v_out := v_out || upper(v_word);
    else
      v_parts := '{}';
      foreach v_part in array string_to_array(v_word, '-') loop
        v_lead := substring(v_part from '^[^[:alnum:]]*');
        v_parts := v_parts || (v_lead || upper(substr(v_part, length(v_lead) + 1, 1)) || substr(v_part, length(v_lead) + 2));
      end loop;
      v_out := v_out || array_to_string(v_parts, '-');
    end if;
    v_prev := v_word;
  end loop;
  return array_to_string(v_out, ' ');
end;
$$;
-- La ejecuta el trigger con el usuario que guarda.
revoke execute on function public.normalize_address(text) from public, anon;
grant execute on function public.normalize_address(text) to authenticated;

create or replace function public.normalize_record_text()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_names text[];
  v_emails text[];
  v_addresses text[];
  v_field text;
  v_new jsonb := to_jsonb(new);
  v_old jsonb;
  v_patch jsonb := '{}'::jsonb;
begin
  if coalesce((v_new ->> 'is_demo')::boolean, false) then
    return new;
  end if;
  case tg_table_name
    when 'accounts' then
      v_names := array['name', 'billing_city', 'billing_state', 'shipping_city', 'shipping_state'];
      v_emails := array['email'];
      v_addresses := array['billing_street', 'shipping_street'];
    when 'contacts' then
      v_names := array['first_name', 'last_name', 'mailing_city', 'mailing_state'];
      v_emails := array['email'];
      v_addresses := array['mailing_street'];
    when 'leads' then
      v_names := array['first_name', 'last_name', 'company', 'city', 'state'];
      v_emails := array['email'];
      v_addresses := array['street'];
    when 'opportunities' then
      v_names := array['name'];
      v_emails := '{}';
      v_addresses := array['delivery_address'];
    when 'account_delivery_points' then
      v_names := array['city'];
      v_emails := '{}';
      v_addresses := array['address'];
    else
      return new;
  end case;
  if tg_op = 'UPDATE' then
    v_old := to_jsonb(old);
  end if;
  foreach v_field in array v_names loop
    continue when v_new ->> v_field is null;
    continue when tg_op = 'UPDATE' and (v_new -> v_field) is not distinct from (v_old -> v_field);
    v_patch := v_patch || jsonb_build_object(v_field, public.normalize_name(v_new ->> v_field));
  end loop;
  foreach v_field in array v_emails loop
    continue when v_new ->> v_field is null;
    continue when tg_op = 'UPDATE' and (v_new -> v_field) is not distinct from (v_old -> v_field);
    v_patch := v_patch || jsonb_build_object(v_field, nullif(lower(btrim(v_new ->> v_field)), ''));
  end loop;
  foreach v_field in array v_addresses loop
    continue when v_new ->> v_field is null;
    continue when tg_op = 'UPDATE' and (v_new -> v_field) is not distinct from (v_old -> v_field);
    v_patch := v_patch || jsonb_build_object(v_field, public.normalize_address(v_new ->> v_field));
  end loop;
  if v_patch <> '{}'::jsonb then
    new := jsonb_populate_record(new, v_patch);
  end if;
  return new;
end;
$$;

-- Corre después de account_delivery_points_default (orden alfabético), que ya quitó los espacios.
create trigger account_delivery_points_normalize_text before insert or update on public.account_delivery_points
  for each row execute function public.normalize_record_text();
