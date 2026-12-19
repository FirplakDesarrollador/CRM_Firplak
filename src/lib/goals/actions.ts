"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { parseAmount, type FormState } from "@/lib/records/form";
import { GOAL_COLUMNS, type GoalPeriodType } from "./periods";
import { FOCUS_LINES } from "@/lib/objects/picklists";

/**
 * Guarda la grilla de metas: `g:<userId|company>:<metric>:<moneda>`; vacío elimina la meta. Con ella va la TRM de
 * presupuesto del año (`budget_rate`), que solo llega en el formulario de quien define las metas de la compañía.
 */
export async function saveGoals(periodType: GoalPeriodType, start: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const supabase = await createClient();
  const { data: existing } = await supabase
    .from("sales_goals").select("id, user_id, metric, currency").eq("period_type", periodType).eq("period_start", start);
  const find = (userId: string | null, metric: string, currency: string) =>
    (existing ?? []).find((g) => g.user_id === userId && g.metric === metric && g.currency === currency);

  let saved = 0;
  const errors: string[] = [];
  for (const [key, raw] of fd.entries()) {
    if (!key.startsWith("g:")) continue;
    const [, who, metric, currency = "COP"] = key.split(":");
    if (!GOAL_COLUMNS.some((m) => m.key === metric && m.currency === currency)) continue;
    const userId = who === "company" ? null : who;
    const value = String(raw).trim();
    const current = find(userId, metric, currency);
    if (!value) {
      if (current) await supabase.from("sales_goals").delete().eq("id", current.id);
      continue;
    }
    const target = parseAmount(value);
    if (target === null || target < 0) { errors.push(`Valor no válido: ${value}`); continue; }
    const { error } = current
      ? await supabase.from("sales_goals").update({ target }).eq("id", current.id)
      : await supabase.from("sales_goals").insert({ user_id: userId, metric, period_type: periodType, period_start: start, target, currency });
    if (error) errors.push(error.message.includes("row-level security") ? "Sin permiso para alguna de las metas" : error.message);
    else saved += 1;
  }
  // TRM de presupuesto del año del periodo: con ella se pasa a pesos la meta del exterior. Vacía, se quita.
  if (fd.has("budget_rate")) {
    const year = Number(start.slice(0, 4));
    const raw = String(fd.get("budget_rate") ?? "").trim();
    const rate = raw ? parseAmount(raw) : null;
    if (raw && (rate === null || rate <= 0)) errors.push(`TRM de presupuesto no válida: ${raw}`);
    else {
      const { error } = rate === null
        ? await supabase.from("budget_rates").delete().eq("year", year)
        : await supabase.from("budget_rates").upsert({ year, rate }, { onConflict: "year" });
      if (error) errors.push(error.message.includes("row-level security") ? "Sin permiso para definir la TRM de presupuesto" : error.message);
    }
  }
  revalidatePath("/", "layout");
  if (errors.length) return { message: [...new Set(errors)].join(" · ") };
  return { ok: true, message: `${saved} meta(s) guardada(s)` };
}

/**
 * Guarda las metas de visitas del mes: `v:<userId>:<n>`, con n = 0 para el total y 1… para cada línea de enfoque,
 * en el orden de `FOCUS_LINES`. Vacío quita esa meta.
 */
export async function saveVisitGoals(month: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const supabase = await createClient();
  const lines = ["", ...FOCUS_LINES];
  let saved = 0;
  const errors: string[] = [];
  for (const [key, raw] of fd.entries()) {
    if (!key.startsWith("v:")) continue;
    const [, userId, index] = key.split(":");
    const line = lines[Number(index)];
    if (!userId || line === undefined) continue;
    const value = String(raw).trim();
    if (!value) {
      const { error } = await supabase.from("visit_goals").delete().eq("user_id", userId).eq("month_start", month).eq("focus_line", line);
      if (error) errors.push(error.message);
      continue;
    }
    const target = parseAmount(value);
    if (target === null || target < 0 || !Number.isInteger(target)) { errors.push(`Valor no válido: ${value}`); continue; }
    const { error } = await supabase.from("visit_goals")
      .upsert({ user_id: userId, month_start: month, focus_line: line, target }, { onConflict: "user_id,month_start,focus_line" });
    if (error) errors.push(error.message.includes("row-level security") ? "Sin permiso para alguna de las metas" : error.message);
    else saved += 1;
  }
  revalidatePath("/", "layout");
  if (errors.length) return { message: [...new Set(errors)].join(" · ") };
  return { ok: true, message: `${saved} meta(s) guardada(s)` };
}

/** Ajuste del gerente al pronóstico de un asesor (vacío = quitar el ajuste). */
export async function saveForecastAdjustment(userId: string, periodType: GoalPeriodType, start: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const supabase = await createClient();
  const raw = String(fd.get("amount") ?? "").trim();
  const note = String(fd.get("note") ?? "").trim() || null;
  if (!raw) {
    await supabase.from("forecast_adjustments").delete().eq("user_id", userId).eq("period_type", periodType).eq("period_start", start);
    revalidatePath("/pronostico");
    return { ok: true, message: "Ajuste eliminado" };
  }
  const amount = parseAmount(raw);
  if (amount === null || amount < 0) return { message: "Valor no válido" };
  const { error } = await supabase.from("forecast_adjustments").upsert(
    { user_id: userId, period_type: periodType, period_start: start, amount, note },
    { onConflict: "user_id,period_type,period_start" },
  );
  if (error) return { message: error.message.includes("row-level security") ? "Solo el gerente puede ajustar este pronóstico." : error.message };
  revalidatePath("/pronostico");
  return { ok: true, message: "Ajuste guardado" };
}

/**
 * Ajuste de fecha de un pedido abierto de SAP: en qué mes debe contar en el pronóstico (vacío = quitar el ajuste y
 * volver a la fecha de SAP). Solo lo puede hacer quien personaliza el sistema; no cambia nada en SAP.
 */
export async function saveBacklogOverride(docEntry: number, sourceMonth: string, targetMonth: string | null, note: string): Promise<FormState> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_backlog_override", {
    p_doc_entry: docEntry, p_source_month: sourceMonth, p_target_month: (targetMonth ?? null) as unknown as string, p_note: note.trim() || undefined,
  });
  if (error) return { message: error.message };
  revalidatePath("/pronostico");
  revalidatePath("/pronostico/ajustes");
  return { ok: true, message: targetMonth ? "Ajuste guardado" : "Ajuste eliminado" };
}

export type StatConfirmMode = "closed" | "remaining" | "skip";

/**
 * Confirma el mes de un cliente del exterior en la proyección estadística (o quita la confirmación con `mode` nulo):
 * cierra en lo ya pedido, falta por pedir un valor, o no compra ese mes. Solo quien personaliza el sistema.
 */
export async function saveStatConfirmation(unitKey: string, month: string, mode: StatConfirmMode | null, amount: string, note: string): Promise<FormState> {
  const supabase = await createClient();
  const value = mode === "remaining" ? parseAmount(amount) : null;
  if (mode === "remaining" && (value === null || value < 0)) return { message: "Escribe cuánto falta por pedir." };
  const { error } = await supabase.rpc("set_stat_confirmation", {
    p_unit_key: unitKey, p_month: month, p_mode: (mode ?? null) as unknown as string, p_amount: value ?? undefined, p_note: note.trim() || undefined,
  });
  if (error) return { message: error.message };
  revalidatePath("/pronostico");
  revalidatePath("/pronostico/clientes-por-pedir");
  return { ok: true, message: mode ? "Confirmación guardada" : "Confirmación quitada" };
}

/** Baja definitiva de un cliente del exterior en la proyección (o su restauración): no se proyecta hasta que vuelva a comprar. */
export async function saveStatPause(unitKey: string, paused: boolean, note: string): Promise<FormState> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_stat_pause", { p_unit_key: unitKey, p_paused: paused, p_note: note.trim() || undefined });
  if (error) return { message: error.message };
  revalidatePath("/pronostico");
  revalidatePath("/pronostico/clientes-por-pedir");
  return { ok: true, message: paused ? "Baja guardada" : "Baja quitada" };
}

export type StatForOrder = { unit_key: string; name: string; month_start: string; placed: number; projected: number };

/** Al adelantar un pedido: lo que la estadística todavía proyecta para ese cliente en el mes de destino, si le falta algo. */
export async function loadStatForOrder(docEntry: number, month: string): Promise<StatForOrder | null> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("forecast_stat_for_order", { p_doc_entry: docEntry, p_month: month });
  const row = data?.[0];
  if (!row || row.confirm_mode || Number(row.projected) <= 0) return null;
  return { unit_key: row.unit_key, name: row.name, month_start: row.month_start, placed: Number(row.placed), projected: Number(row.projected) };
}

export type BreakdownCustomer = { key: string; name: string; invoiced: number; backlog: number; opportunities: number; projected: number };

/** Clientes de una fila de la composición del pronóstico (un corte y su valor), con sus capas. */
export async function loadBreakdownCustomers(periodType: GoalPeriodType, start: string, dimension: string, key: string, userId: string | null,
  filters: Record<string, string> | null = null): Promise<BreakdownCustomer[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("forecast_real_breakdown_customers", {
    p_period_type: periodType, p_period_start: start, p_dimension: dimension, p_key: key, p_user: userId ?? undefined,
    ...(filters ? { p_filters: filters } : {}),
  });
  return (data ?? []).map((r) => ({ key: r.key, name: r.name, invoiced: Number(r.invoiced), backlog: Number(r.backlog), opportunities: Number(r.opportunities), projected: Number(r.projected) }));
}

/** La composición del pronóstico real por todos los cortes, con el mercado y el canal elegidos. */
export async function loadBreakdown(periodType: GoalPeriodType, start: string, userId: string | null, market: string | null, channel: string | null) {
  const supabase = await createClient();
  const { data } = await supabase.rpc("forecast_real_breakdown", {
    p_period_type: periodType, p_period_start: start, p_user: userId ?? undefined,
    p_market: market === "nacional" || market === "internacional" ? market : undefined, p_channel: channel ?? undefined,
  });
  return (data ?? []).map((r) => ({ dimension: r.dimension, key: r.key, invoiced: Number(r.invoiced), backlog: Number(r.backlog), opportunities: Number(r.opportunities), projected: Number(r.projected) }));
}

/** Toma ahora la instantánea del pronóstico (también corre cada lunes con pg_cron). */
export async function takeForecastSnapshot(_prev?: FormState, _fd?: FormData): Promise<FormState> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("take_forecast_snapshot");
  if (error) return { message: error.message.includes("No autorizado") ? "No tienes permiso para tomar instantáneas." : error.message };
  revalidatePath("/pronostico");
  return { ok: true, message: "Instantánea guardada" };
}
