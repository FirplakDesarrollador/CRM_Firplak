-- Firplak CRM · Más siglas en la regla de nombres.
-- Las cuentas del exterior traen formas societarias que la regla dejaba como «Srl» o «Llc», y nombres con letras
-- unidas por «&» que quedaban «P&p». Ahora: SRL / S.R.L. y LLC / L.L.C. se escriben en su forma, las letras sueltas
-- unidas con «&» van en mayúscula («P&P») y también las siglas escritas con puntos («U.S.»).
-- Solo cambia cómo se guarda un nombre de aquí en adelante; no reescribe los que ya están.

create or replace function public.normalize_name(p_text text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_words text[];
  v_out text[] := '{}';
  v_word text;
  v_part text;
  v_parts text[];
  v_lead text;
  v_fixed text;
  v_prev text;
  i int := 0;
  v_preps constant text[] := array['de', 'del', 'y', 'e', 'o', 'u', 'en', 'a', 'al', 'con', 'por', 'para', 'sin', 'sobre', 'entre'];
  v_articles constant text[] := array['el', 'la', 'los', 'las'];
  v_suffixes constant jsonb := '{"s.a.s.":"S.A.S.","s.a.s":"S.A.S.","sas":"S.A.S.","s.a.":"S.A.","s.a":"S.A.","ltda":"Ltda.","ltda.":"Ltda.",
    "e.u.":"E.U.","c.i.":"C.I.","d.c.":"D.C.","s.c.a.":"S.C.A.","s.c.s.":"S.C.S.",
    "srl":"SRL","s.r.l.":"S.R.L.","s.r.l":"S.R.L.","llc":"LLC","l.l.c.":"L.L.C."}';
begin
  if p_text is null then
    return null;
  end if;
  p_text := btrim(regexp_replace(p_text, '\s+', ' ', 'g'));
  if p_text = '' then
    return p_text;
  end if;
  v_words := string_to_array(lower(p_text), ' ');
  foreach v_word in array v_words loop
    i := i + 1;
    v_fixed := v_suffixes ->> v_word;
    if i > 1 and v_fixed is not null then
      v_out := v_out || v_fixed;
    elsif i > 1 and v_word = any (v_preps) then
      v_out := v_out || v_word;
    elsif i > 1 and v_word = any (v_articles) and v_prev = any (v_preps) then
      v_out := v_out || v_word;
    elsif v_word ~ '^[a-z](&[a-z])+$' or v_word ~ '^([a-z]\.){2,}$' then
      -- Letras sueltas unidas con «&» («P&P») y siglas con puntos («U.S.») van en mayúscula.
      v_out := v_out || upper(v_word);
    elsif v_word ~ '^(ii|iii|iv|vi|vii|viii|ix|xi|xii|xiii|xiv|xv)$' then
      v_out := v_out || upper(v_word);
    else
      -- Mayúscula en la primera letra de cada parte unida con guion («Jean-Pierre»); si la palabra
      -- empieza por un número («4x4», «2do») se deja como está.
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
