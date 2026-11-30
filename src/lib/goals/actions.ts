"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { parseAmount, type FormState } from "@/lib/records/form";
import { GOAL_METRICS, type GoalPeriodType } from "./periods";

/** Guarda la grilla de metas: `g:<userId|company>:<metric>`; vacío elimina la meta. */
export async function saveGoals(periodType: GoalPeriodType, start: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const supabase = await createClient();
  const { data: existing } = await supabase
    .from("sales_goals").select("id, user_id, metric").eq("period_type", periodType).eq("period_start", start);
  const find = (userId: string | null, metric: string) =>
    (existing ?? []).find((g) => g.user_id === userId && g.metric === metric);

  let saved = 0;
  const errors: string[] = [];
  for (const [key, raw] of fd.entries()) {
    if (!key.startsWith("g:")) continue;
    const [, who, metric] = key.split(":");
    if (!GOAL_METRICS.some((m) => m.key === metric)) continue;
    const userId = who === "company" ? null : who;
    const value = String(raw).trim();
    const current = find(userId, metric);
    if (!value) {
      if (current) await supabase.from("sales_goals").delete().eq("id", current.id);
      continue;
    }
    const target = parseAmount(value);
    if (target === null || target < 0) { errors.push(`Valor no válido: ${value}`); continue; }
    const { error } = current
      ? await supabase.from("sales_goals").update({ target }).eq("id", current.id)
      : await supabase.from("sales_goals").insert({ user_id: userId, metric, period_type: periodType, period_start: start, target });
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

/**
 * Da de baja (o restaura) a un cliente del exterior en la proyección estadística de un mes: ese mes no se proyecta y,
 * si compra cada cierto tiempo, pasa al mes siguiente. Solo quien personaliza el sistema.
 */
export async function saveStatDismissal(unitKey: string, month: string, dismissed: boolean, note: string): Promise<FormState> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_stat_dismissal", { p_unit_key: unitKey, p_month: month, p_dismissed: dismissed, p_note: note.trim() || undefined });
  if (error) return { message: error.message };
  revalidatePath("/pronostico");
  revalidatePath("/pronostico/clientes-por-pedir");
  return { ok: true, message: dismissed ? "Baja guardada" : "Baja quitada" };
}

export type BreakdownCustomer = { key: string; name: string; invoiced: number; backlog: number; opportunities: number; projected: number };

/** Clientes de una fila de la composición del pronóstico (un corte y su valor), con sus capas. */
export async function loadBreakdownCustomers(periodType: GoalPeriodType, start: string, dimension: string, key: string, userId: string | null,
  market: string | null = null, channel: string | null = null): Promise<BreakdownCustomer[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("forecast_real_breakdown_customers", {
    p_period_type: periodType, p_period_start: start, p_dimension: dimension, p_key: key, p_user: userId ?? undefined,
    p_market: market === "nacional" || market === "internacional" ? market : undefined, p_channel: channel ?? undefined,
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
