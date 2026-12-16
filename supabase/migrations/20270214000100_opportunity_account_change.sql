-- Auditoría (hallazgo 2): cambiar la cuenta de una oportunidad dejaba sus cotizaciones apuntando al cliente anterior
-- (la regla solo se revisaba al guardar la cotización). Decisión de Luis (2026-12-15):
--   · Con cotizaciones o pedidos, el asesor no puede cambiar la cuenta.
--   · Quien puede «manejar clientes» sí, para corregir un error del asesor, y el cambio lleva los borradores a la
--     cuenta nueva en la misma operación (facturar a, direcciones, condiciones de pago y contacto).
--   · Ni con ese permiso si ya hay cotizaciones que salieron de Borrador o pedidos (lo emitido es historia), ni si
--     la cuenta nueva es de otro mercado o canal (cambian la moneda y la lista de precios): va una oportunidad nueva.
-- La fusión de cuentas duplicadas (`merge_records`) mueve ella misma oportunidades, cotizaciones y pedidos: no pasa por aquí.

create or replace function public.opportunity_account_change_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_quotes int;
  v_issued int;
  v_orders int;
  v_old public.accounts%rowtype;
  v_new public.accounts%rowtype;
begin
  if new.account_id is not distinct from old.account_id or old.account_id is null
     or coalesce(current_setting('firplak.account_merge', true), '') = '1' then
    return new;
  end if;
  select count(*), count(*) filter (where q.status <> 'Borrador') into v_quotes, v_issued
    from public.quotes q where q.opportunity_id = new.id;
  select count(*) into v_orders from public.orders o where o.opportunity_id = new.id;
  if v_quotes = 0 and v_orders = 0 then return new; end if;

  if auth.uid() is not null and not public.has_perm('system', 'manage_customers') then
    raise exception 'Esta oportunidad ya tiene cotizaciones o pedidos: no puedes cambiarle la cuenta. Si la cuenta quedó mal, pídele el cambio a quien administra los clientes.'
      using errcode = '23514';
  end if;
  if v_issued > 0 or v_orders > 0 then
    raise exception 'Esta oportunidad ya tiene cotizaciones presentadas o pedidos a nombre de la cuenta actual: no se puede pasar a otra cuenta. Crea una oportunidad nueva para la cuenta correcta.'
      using errcode = '23514';
  end if;
  if new.account_id is null then
    raise exception 'Una oportunidad con cotizaciones no puede quedar sin cuenta.' using errcode = '23514';
  end if;
  select * into v_old from public.accounts where id = old.account_id;
  select * into v_new from public.accounts where id = new.account_id;
  if v_new.market is distinct from v_old.market or v_new.industry is distinct from v_old.industry then
    raise exception 'La cuenta «%» es de otro mercado o canal: los precios y la moneda de las cotizaciones no le sirven. Crea una oportunidad nueva para esa cuenta.', v_new.name
      using errcode = '23514';
  end if;
  return new;
end;
$$;

-- Pasada la revisión, los borradores siguen a la oportunidad: la regla de la cotización les pone el nombre, las
-- direcciones y las condiciones de pago de la cuenta nueva.
create or replace function public.opportunity_account_change_quotes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('firplak.account_merge', true), '') = '1' then return null; end if;
  update public.quotes q
     set account_id = new.account_id,
         contact_id = case when new.contact_id is distinct from old.contact_id then new.contact_id else q.contact_id end
   where q.opportunity_id = new.id and q.account_id is distinct from new.account_id;
  return null;
end;
$$;

revoke all on function public.opportunity_account_change_check() from public, anon, authenticated;
revoke all on function public.opportunity_account_change_quotes() from public, anon, authenticated;

create trigger opportunities_account_change_check before update of account_id on public.opportunities
  for each row execute function public.opportunity_account_change_check();
create trigger opportunities_account_change_quotes after update of account_id on public.opportunities
  for each row when (new.account_id is distinct from old.account_id) execute function public.opportunity_account_change_quotes();

-- La fusión de cuentas se anuncia para que estas reglas la dejen pasar.
do $do$
declare
  v_def text;
begin
  select pg_get_functiondef(p.oid) into v_def from pg_proc p
   where p.proname = 'merge_records' and p.pronamespace = 'public'::regnamespace;
  if v_def !~ 'firplak\.account_merge' then
    v_def := regexp_replace(v_def, '(update public\.opportunities set account_id = p_master)',
      E'perform set_config(''firplak.account_merge'', ''1'', true);\n    \\1');
    if v_def !~ 'firplak\.account_merge' then raise exception 'No se pudo anunciar la fusión de cuentas en merge_records'; end if;
    execute v_def;
  end if;
end;
$do$;
