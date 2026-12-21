-- La categoría de pronóstico de una oportunidad la decide su etapa (Configuración → Embudos), no quien la edita.
--   1. Cualquier intento de cambiarla a mano vuelve a la de la etapa.
--   2. Si el administrador cambia la categoría de una etapa, las oportunidades de esa etapa la siguen.
--   3. Las oportunidades que hoy tienen una distinta a la de su etapa se igualan.

create or replace function public.opportunity_forecast_from_stage()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_category text;
begin
  select s.forecast_category into v_category from public.pipeline_stages s where s.id = new.stage_id;
  if v_category is not null then
    new.forecast_category := v_category;
  end if;
  return new;
end;
$$;

revoke all on function public.opportunity_forecast_from_stage() from public, anon, authenticated;

create trigger opportunities_forecast_from_stage
  before update of forecast_category on public.opportunities
  for each row execute function public.opportunity_forecast_from_stage();

create or replace function public.stage_forecast_to_opportunities()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.opportunities o set forecast_category = new.forecast_category
  where o.stage_id = new.id
    and o.forecast_category is distinct from new.forecast_category
    and not public.is_record_locked('opportunities', o.id);
  return new;
end;
$$;

revoke all on function public.stage_forecast_to_opportunities() from public, anon, authenticated;

create trigger pipeline_stages_forecast_to_opportunities
  after update of forecast_category on public.pipeline_stages
  for each row execute function public.stage_forecast_to_opportunities();

update public.opportunities o set forecast_category = s.forecast_category
from public.pipeline_stages s
where s.id = o.stage_id
  and o.forecast_category is distinct from s.forecast_category
  and not public.is_record_locked('opportunities', o.id);
