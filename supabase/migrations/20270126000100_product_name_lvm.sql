-- Firplak CRM · «Lvm» en los nombres de producto (Luis: «LVM» en mayúscula no se ve bien; KT, CP y M1.5 sí).
-- Sale de la lista de siglas, así que de ahora en adelante queda como cualquier palabra, y se corrigen los
-- productos que ya se habían guardado con «LVM».
delete from public.product_name_terms where term = 'lvm';

update public.products set name = regexp_replace(name, '\mLVM\M', 'Lvm', 'g')
 where not is_demo and name ~ '\mLVM\M';
