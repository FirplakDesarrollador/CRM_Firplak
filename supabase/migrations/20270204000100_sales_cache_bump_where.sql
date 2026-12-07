-- Firplak CRM · El aviso de «cambió algo de ventas» ya no frena los guardados.
-- En producción, lo que llega por la API corre con «safeupdate», que rechaza cualquier UPDATE sin WHERE
-- («UPDATE requires a WHERE clause»). sap_sales_cache_bump subía la versión de la caché sin WHERE, así que desde
-- 20270201000100 fallaba todo guardado que la dispara: crear una cuenta con Código SAP, cambiarle el nombre o el
-- código, borrarla, cambiar el nombre de una persona y las cargas de ventas del agente de SAP.
-- La tabla tiene una sola fila; «where true» dice lo mismo y pasa la regla.
create or replace function public.sap_sales_cache_bump()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.sap_sales_cache_version set version = version + 1 where true;
  return null;
end;
$$;
revoke execute on function public.sap_sales_cache_bump() from public, anon, authenticated;
