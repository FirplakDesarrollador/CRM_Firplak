-- Indicadores · Ventas facturadas por subgrupo o segmento: el Marketplace de Autoservicio va aparte.
--
-- Pedido de Luis (2026-12-03): en el subgrupo «Autoservicio» hay ventas marcadas en SAP con el segmento
-- «Marketplace» (lo que se vende por el marketplace de la cadena). Esas ventas salen en su propia fila,
-- «Autoservicio · Marketplace»; las que no tienen segmento, o tienen otro, siguen en «Autoservicio».
-- Los constructores del mercado nacional siguen por segmento y los demás subgrupos no cambian.
--
-- Sigue siendo incrustable (inmutable, sin tablas y sin `set search_path`): ver 20270113000100.
create or replace function public.sap_sales_group_label(p_channel text, p_zone text, p_card_code text, p_segment text, p_subgroup text)
returns text
language sql
immutable
as $$
  select case when p_channel = 'Canal Constructores' and not public.sap_is_international(p_zone, p_card_code)
              then 'Constructores · ' || coalesce(nullif(trim(p_segment), ''), 'Sin segmento')
              when trim(p_subgroup) = 'Autoservicio' and lower(trim(p_segment)) = 'marketplace'
              then 'Autoservicio · Marketplace'
              else coalesce(nullif(trim(p_subgroup), ''), 'Sin subgrupo') end;
$$;
