-- Ventas: familias agrupadas (pedido de Luis, 2026-12-13).
-- Las familias de apoyo de SAP (finanzas, exhibición, empaque, materias primas, muestras…) se leen como «OTROS», y los
-- dos tipos de hidromasaje (HIDROPOR, HIDROEMP) como «HIDROTERAPIA». Se agrupa al guardar la línea de venta, así todos los
-- tableros, filtros y rankings que leen `family` quedan agrupados sin cambiar sus funciones. La familia tal como llegó
-- de SAP se conserva en `family_source`.

alter table public.sap_sales add column family_source text;
comment on column public.sap_sales.family_source is 'Familia del artículo tal como la trae el informe de ventas de SAP, antes de agrupar.';
comment on column public.sap_sales.family is 'Familia del artículo ya agrupada para los tableros (ver sap_sales_family_group). La original queda en family_source.';

create function public.sap_sales_family_group(p_family text)
returns text
language sql
immutable
as $$
  select case
    when upper(trim(p_family)) in ('FINANZAS', 'EXHIBICN', 'MEMPAQUE', 'INDIPROD', 'PROTYMUEST', 'OTRASMP', 'PRODUCCN', 'SOLCIVIL', 'MPDIRECT') then 'OTROS'
    when upper(trim(p_family)) in ('HIDROPOR', 'HIDROEMP') then 'HIDROTERAPIA'
    else p_family
  end;
$$;
comment on function public.sap_sales_family_group(text) is 'Familia con la que una línea de venta aparece en los tableros: agrupa las de apoyo en OTROS y los hidromasajes en HIDROTERAPIA.';

-- Lo ya cargado.
update public.sap_sales set family_source = family, family = public.sap_sales_family_group(family) where true;

create function public.sap_sales_family_set()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.family is distinct from old.family then
    new.family_source := new.family;
    new.family := public.sap_sales_family_group(new.family);
  end if;
  return new;
end;
$$;
revoke execute on function public.sap_sales_family_set() from public, anon, authenticated;
revoke execute on function public.sap_sales_family_group(text) from public, anon;

create trigger sap_sales_family_set before insert or update of family on public.sap_sales
  for each row execute function public.sap_sales_family_set();
