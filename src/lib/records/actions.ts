"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect, RedirectType } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getObject, isObjectKey, type ListDefinition, type ObjectKey } from "@/lib/objects";
import { getObjectDef, untypedClient } from "./data";
import type { FormState } from "./form";
import { friendlyError, persistRecord } from "./persist";
import { addCartLines, addCartLinesToOrder } from "@/lib/products/cart";
import { insertActivity } from "./activities";
import { validateRecord, withStageEffects } from "@/lib/rules/server";
import { runAutomations } from "@/lib/rules/automation";
import { syncActivityToMicrosoft } from "@/lib/ms365/sync";

export async function saveRecord(objectKey: ObjectKey, id: string | null, _prev: FormState, formData: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const def = await getObjectDef(objectKey);
  const result = await persistRecord(objectKey, id, formData, user, { ignoreDuplicates: formData.get("_ignore_duplicates") === "1" });
  if (!result.ok) return result.state;

  revalidatePath("/", "layout");
  // El servidor ya guardó: la pantalla siguiente lo confirma con «✓ … guardada» (SavedNotice lee y borra esta galleta).
  (await cookies()).set("crm_guardado", objectKey, { path: "/", maxAge: 30, sameSite: "lax" });
  // Cotización o pedido directo creados desde la selección de productos («carrito»): entran sus líneas y la ficha dice cuántas.
  const cart = String(formData.get("_cart") ?? "");
  if ((objectKey === "quotes" || objectKey === "orders") && !id && result.id && cart) {
    const { added, skipped } = objectKey === "quotes" ? await addCartLines(result.id, cart) : await addCartLinesToOrder(result.id, cart);
    const qs = new URLSearchParams({ seleccion: String(added) });
    if (skipped.length) qs.set("sin_precio", skipped.slice(0, 8).join(" · "));
    redirect(`${def.path}/${result.id}?${qs.toString()}`, RedirectType.replace);
  }
  const returnTo = String(formData.get("_return") ?? "");
  // «replace»: la pantalla que sigue ocupa el lugar del formulario en el historial, para que volver no regrese a él.
  redirect(returnTo.startsWith("/") ? returnTo : `${def.path}/${result.id}`, RedirectType.replace);
}

export async function deleteRecord(objectKey: ObjectKey, id: string): Promise<FormState> {
  const def = getObject(objectKey);
  const db = await untypedClient();
  const { data, error } = await db.from(def.table).delete().eq("id", id).select("id");
  if (error) return { message: friendlyError(error.message) };
  if (!data?.length) return { message: "No tienes permiso para eliminar este registro." };
  revalidatePath("/", "layout");
  redirect(def.path);
}

export async function moveOpportunityStage(id: string, stageId: string, lossReason?: string): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const supabase = await createClient();
  const { data: before } = await supabase.from("opportunities").select("*").eq("id", id).maybeSingle();
  if (!before) return { message: "La oportunidad no existe o no tienes acceso." };
  const patch: { stage_id: string; loss_reason?: string } = { stage_id: stageId };
  if (lossReason) patch.loss_reason = lossReason;
  const candidate = await withStageEffects({ ...before, ...patch }, true);
  const invalid = await validateRecord("opportunities", candidate, user.id);
  if (invalid) return { message: invalid.message };
  const { data, error } = await supabase.from("opportunities").update(patch).eq("id", id).select("id");
  if (error) return { message: friendlyError(error.message) };
  if (!data?.length) return { message: "No tienes permiso para mover esta oportunidad." };
  await runAutomations("opportunities", "update", id, before, user.id);
  revalidatePath("/", "layout");
  return { ok: true };
}

export type QuotePart = { id: string; quote_number: string | null; name: string; status: string; net_total: number; currency: string };

/** Cotizaciones abiertas de la oportunidad (sus partes): las que «Marcar ganada» pregunta si se ganaron. */
export async function openQuoteParts(id: string): Promise<{ parts: QuotePart[]; message?: string }> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const supabase = await createClient();
  const { data: opp } = await supabase.from("opportunities").select("currency").eq("id", id).maybeSingle();
  if (!opp) return { parts: [], message: "La oportunidad no existe o no tienes acceso." };
  const { data, error } = await supabase.from("quotes").select("id, quote_number, name, status, net_total, currency")
    .eq("opportunity_id", id).eq("currency", opp.currency).not("status", "in", "(Aceptada,Rechazada,Reemplazada)").order("created_at");
  if (error) return { parts: [], message: friendlyError(error.message) };
  // Un borrador vacío no es una parte del negocio: ni suma ni se puede ganar.
  return { parts: (data ?? []).filter((q) => !(q.status === "Borrador" && Number(q.net_total) === 0)).map((q) => ({ ...q, net_total: Number(q.net_total) })) };
}

/**
 * Gana la oportunidad diciendo qué cotizaciones se ganaron. Todas: la oportunidad queda ganada. Algunas: cada una se
 * separa en su oportunidad ganada y esta sigue abierta con lo que falta (`partial`).
 */
export async function winOpportunityParts(id: string, quoteIds: string[]): Promise<FormState & { partial?: boolean }> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const supabase = await createClient();
  const { data: before } = await supabase.from("quotes").select("*").in("id", quoteIds).eq("opportunity_id", id);
  if (!before?.length || before.length !== new Set(quoteIds).size) return { message: "Alguna de las cotizaciones elegidas ya no está en esta oportunidad: vuelve a intentarlo." };
  for (const quote of before) {
    const invalid = await validateRecord("quotes", { ...quote, status: "Aceptada" }, user.id);
    if (invalid) return { message: `${quote.quote_number ?? quote.name}: ${invalid.message}` };
  }
  const { data, error } = await supabase.rpc("win_opportunity_parts", { p_opp: id, p_quotes: quoteIds });
  if (error) return { message: friendlyError(error.message) };
  for (const quote of before) await runAutomations("quotes", "update", quote.id, quote as Record<string, unknown>, user.id);
  revalidatePath("/", "layout");
  return { ok: true, partial: data === "partial" };
}

// ---------------------------------------------------------------------------
// Actividades
// ---------------------------------------------------------------------------
export async function createActivity(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const result = await insertActivity(formData, user);
  if (!result.ok) return result.state;
  revalidatePath("/", "layout");
  return { ok: true, message: "Actividad registrada" };
}

export async function setActivityStatus(id: string, status: "pending" | "completed" | "cancelled"): Promise<FormState> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("activities").update({ status }).eq("id", id).select("id");
  if (error) return { message: friendlyError(error.message) };
  if (!data?.length) return { message: "No tienes permiso para modificar esta actividad." };
  await syncActivityToMicrosoft(id);
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function deleteActivity(id: string): Promise<FormState> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("activities").delete().eq("id", id).select("id");
  if (error) return { message: friendlyError(error.message) };
  if (!data?.length) return { message: "No tienes permiso para eliminar esta actividad." };
  revalidatePath("/", "layout");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Vistas de lista
// ---------------------------------------------------------------------------
export async function saveListView(object: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!isObjectKey(object)) return { message: "Objeto no válido" };
  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { errors: { name: "Ponle un nombre a la vista" } };

  let definition: ListDefinition;
  try {
    definition = JSON.parse(String(formData.get("definition") ?? "{}"));
  } catch {
    return { message: "Definición de vista no válida" };
  }
  const shared = formData.get("is_shared") === "on";
  const id = String(formData.get("id") ?? "") || null;

  const supabase = await createClient();
  const payload = { object, name, definition, is_shared: shared, owner_id: user.id };
  const { data, error } = id
    ? await supabase.from("list_views").update({ name, definition, is_shared: shared }).eq("id", id).select("id").single()
    : await supabase.from("list_views").insert(payload).select("id").single();
  if (error) return { message: friendlyError(error.message) };

  revalidatePath("/", "layout");
  const def = getObject(object);
  redirect(`${def.path}?view=${data.id}`);
}

export async function deleteListView(object: string, id: string): Promise<FormState> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("list_views").delete().eq("id", id).select("id");
  if (error) return { message: friendlyError(error.message) };
  if (!data?.length) return { message: "No puedes eliminar esta vista." };
  revalidatePath("/", "layout");
  redirect(isObjectKey(object) ? getObject(object).path : "/");
}
