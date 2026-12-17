-- Ventas de SAP en Indicadores: el equipo ve las ventas de su jefe.
--
-- Hasta ahora cada quien veía las ventas de su vendedor de SAP y las de sus subordinados. Un promotor no tiene
-- vendedor en SAP y su ejecutivo es su jefe, así que sus tarjetas salían vacías. Ahora las ventas siguen la misma
-- regla que las oportunidades: si la rama comparte «clientes y negocios» (el ejecutivo y sus promotores), todos
-- en la rama ven las ventas de los vendedores de la rama. Fuera de una rama que comparte, nada cambia.

create or replace function public.sap_sales_can_see_owner(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select p_user is not null and (
    public.can_access_owner(p_user)
    or p_user = any(public.readable_owner_ids('opportunities'))
  );
$$;
revoke execute on function public.sap_sales_can_see_owner(uuid) from public, anon;
grant execute on function public.sap_sales_can_see_owner(uuid) to authenticated;

-- Las nueve funciones de ventas usan la misma línea para saber qué vendedores le tocan a quien consulta.
-- Se cambia solo esa llamada; el resto de cada función y sus permisos quedan como estaban.
do $$
declare
  f record;
  n int := 0;
begin
  for f in
    select p.oid, pg_get_functiondef(p.oid) as def
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
      and pg_get_functiondef(p.oid) like '%public.can_access_owner(x.user_id)%'
  loop
    execute replace(f.def, 'public.can_access_owner(x.user_id)', 'public.sap_sales_can_see_owner(x.user_id)');
    n := n + 1;
  end loop;
  if n <> 9 then
    raise exception 'Se esperaban 9 funciones de ventas por cambiar y se encontraron %', n;
  end if;
end;
$$;
