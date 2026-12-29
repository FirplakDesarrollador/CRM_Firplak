"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { friendlyError } from "@/lib/records/persist";

export type CountingResult = { ok: boolean; message?: string };
export type PartRole = "adds" | "replaces" | "alternative";

const UUID = /^[0-9a-f-]{36}$/i;

/** El asesor marca, en la oportunidad, cuáles de sus cotizaciones abiertas cuentan en el valor y el pronóstico. */
export async function markQuotesThatCount(opportunityId: string, quoteIds: string[]): Promise<CountingResult> {
  const ids = [...new Set((Array.isArray(quoteIds) ? quoteIds : []).map(String))].filter((id) => UUID.test(id));
  if (!UUID.test(opportunityId)) return { ok: false, message: "Oportunidad no válida" };
  if (!ids.length) return { ok: false, message: "Marca al menos una cotización." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("opportunity_mark_quotes", { p_opp: opportunityId, p_quotes: ids });
  if (error) return { ok: false, message: friendlyError(error.message) };
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Qué es una cotización frente a las demás de su oportunidad: se suma, reemplaza a las anteriores o es una alternativa. */
export async function setQuotePartRole(quoteId: string, role: PartRole): Promise<CountingResult> {
  if (!UUID.test(quoteId) || !["adds", "replaces", "alternative"].includes(role)) return { ok: false, message: "Opción no válida" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("quote_set_part_role", { p_quote: quoteId, p_role: role });
  if (error) return { ok: false, message: friendlyError(error.message) };
  revalidatePath("/", "layout");
  return { ok: true };
}
