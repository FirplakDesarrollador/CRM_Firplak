-- «Gas Natural» es un combustible, no un color. El glosario tenía «natural» como color y product_parse lo
-- tomaba de nombres como «Calentador a Gas Natural». Una frase del glosario gana sobre la palabra suelta, así
-- que basta con declarar la frase: «Natural» sigue siendo color en los demás productos (lavarropas, etc.).
insert into public.product_glossary (term, english, is_color) values
  ('gas natural', 'Natural Gas', false),
  ('gas propano', 'Propane Gas', false),
  ('gas', 'Gas', false)
on conflict (term) do update set english = excluded.english, is_color = excluded.is_color;

-- Los productos que ya habían quedado con ese color por error. Al vaciarlo, el disparador lo vuelve a
-- proponer desde el nombre, que ahora ya no da color.
update public.products p set color = null
 where p.color = 'Natural' and p.name ~* '\mgas\s+natural\M';
