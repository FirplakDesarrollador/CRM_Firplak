-- TRM de presupuesto de 2026 y 2027: los pesos por dólar con los que financiera pasó a pesos el presupuesto del
-- mercado internacional de cada año. Las entregó Luis (2026-12-04) y pidió cargarlas. Con ellas, una meta en USD se
-- lee también en pesos. Si ya hay una tasa digitada en Metas para ese año, se respeta.
insert into public.budget_rates (year, rate) values
  (2026, 3700),
  (2027, 3400)
on conflict (year) do nothing;
