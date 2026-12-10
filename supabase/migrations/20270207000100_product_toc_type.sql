-- Firplak CRM · Productos: Tipo TOC (decisión de Luis, 2026-12-10).
-- Dato comercial, propio del CRM: no es el «Articulo TOC» de SAP (MTS/MTO), que planeación usa para fabricar
-- inventario. Aquí dice qué puede ofrecer el asesor y con qué tiempo:
--   · De Línea: hay materia prima en la compañía; entrega rápida (fabricación de 6 a 7 días más el despacho, o de 15 a
--     20 días) y mínimos pequeños, haya o no inventario fabricado.
--   · Sobre Pedido: la materia prima se le compra al proveedor para ese negocio; de 45 a 60 días y con mínimos de
--     volumen (usual en constructores e internacional).
-- Vacío = sin clasificar. Se llena a mano en la ficha o con la importación por Referencia.
alter table public.products
  add column toc_type text,
  add constraint products_toc_type_check check (toc_type is null or toc_type in ('De Línea', 'Sobre Pedido'));

comment on column public.products.toc_type is
  'Tipo TOC comercial: «De Línea» (materia prima disponible, entrega rápida) o «Sobre Pedido» (materia prima por comprar, 45 a 60 días). No viene de SAP.';

create index products_toc_type_idx on public.products (toc_type) where toc_type is not null;
