"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

const MAX = 60;
const NEEDS_REAPPROVAL = "envíala de nuevo a aprobación";

export type CatalogAddResult = { ok: boolean; added: number; skipped: string[]; message?: string };

/**
 * Agrega a la cotización los productos elegidos en el buscador del catálogo, cada uno con el precio que le toca en
 * la lista de la cotización (la misma regla que al agregarlos de a uno). Los que no tienen precio no entran y se
 * devuelven para avisarlo. Si la cotización ya estaba aprobada o presentada, vuelve a borrador, como al agregar una línea.
 */
export async function addCatalogLines(quoteId: string, items: { id: string; qty: number }[]): Promise<CatalogAddResult> {
  const fail = (message: string): CatalogAddResult => ({ ok: false, added: 0, skipped: [], message });
  if (!/^[0-9a-f-]{36}$/i.test(quoteId)) return fail("Cotización no válida");
  const clean = (Array.isArray(items) ? items : [])
    .map((i) => ({ id: String(i?.id ?? ""), qty: Number(i?.qty) }))
    .filter((i) => /^[0-9a-f-]{36}$/i.test(i.id) && Number.isFinite(i.qty) && i.qty > 0)
    .slice(0, MAX);
  if (!clean.length) return fail("Elige al menos un producto");

  const supabase = await createClient();
  const [{ data: products }, { count }, prices] = await Promise.all([
    supabase.from("products").select("id, name, is_active").in("id", clean.map((i) => i.id)),
    supabase.from("quote_line_items").select("id", { count: "exact", head: true }).eq("quote_id", quoteId),
    Promise.all(clean.map((i) => supabase.rpc("quote_line_price", { p_quote: quoteId, p_product: i.id }))),
  ]);
  const byId = new Map((products ?? []).map((p) => [p.id, p]));
  const skipped: string[] = [];
  const rows: { quote_id: string; product_id: string; description: string; quantity: number; unit_price: number; discount: number; sort_order: number }[] = [];
  clean.forEach((item, index) => {
    const product = byId.get(item.id);
    if (!product?.is_active) return;
    const unitPrice = (prices[index].data as { unit_price: number | null } | null)?.unit_price;
    if (unitPrice === null || unitPrice === undefined) {
      skipped.push(product.name);
      return;
    }
    rows.push({ quote_id: quoteId, product_id: item.id, description: product.name, quantity: item.qty, unit_price: unitPrice, discount: 0, sort_order: (count ?? 0) + rows.length + 1 });
  });
  if (!rows.length) return { ok: false, added: 0, skipped, message: "Ninguno de los productos elegidos tiene precio en la lista de esta cotización." };

  let { error } = await supabase.from("quote_line_items").insert(rows);
  let reopened = false;
  if (error?.message.includes(NEEDS_REAPPROVAL)) {
    const { data } = await supabase.from("quotes").update({ status: "Borrador" }).eq("id", quoteId).in("status", ["Aprobada", "Presentada"]).select("id");
    if (data?.length) {
      ({ error } = await supabase.from("quote_line_items").insert(rows));
      reopened = !error;
    }
  }
  if (error) {
    return fail(error.message.includes("row-level security") || error.message.includes("42501") ? "No tienes permiso para realizar esta acción." : error.message);
  }
  revalidatePath("/", "layout");
  if (reopened) redirect(`/cotizaciones/${quoteId}?reabierta=1`);
  return { ok: true, added: rows.length, skipped };
}
