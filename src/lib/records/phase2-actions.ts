"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import {
  CAMPAIGN_MEMBER_STATUSES, CAMPAIGN_STATUSES, CASE_STATUSES, LEAD_STATUSES, ORDER_STATUSES, QUOTE_STATUSES,
} from "@/lib/objects/picklists";
import { parseAmount, type FormState } from "./form";
import { freeLine } from "./lines";
import { validateRecord } from "@/lib/rules/server";
import { runAutomations } from "@/lib/rules/automation";
import { sendOrderToSapIfEnabled } from "@/lib/sap/quotations";

function friendly(message: string) {
  if (message.includes("row-level security") || message.includes("42501")) return "No tienes permiso para realizar esta acción.";
  if (message.includes("duplicate key")) return "Ese registro ya existe.";
  if (message.includes("violates foreign key")) return "El registro está relacionado con otros datos.";
  return message;
}

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

// ---------------------------------------------------------------------------
// Estados (ruta de estados en la ficha). Solo campos de la lista blanca.
// ---------------------------------------------------------------------------
const STATUS_FIELDS = {
  leads: LEAD_STATUSES.filter((s) => s !== "Convertido"),
  quotes: QUOTE_STATUSES,
  orders: ORDER_STATUSES,
  cases: CASE_STATUSES,
  campaigns: CAMPAIGN_STATUSES,
} as const;

export async function setStatus(object: keyof typeof STATUS_FIELDS, id: string, status: string): Promise<FormState> {
  if (!(STATUS_FIELDS[object] as readonly string[]).includes(status)) return { message: "Estado no válido" };
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const supabase = await createClient();
  const { data: before } = await supabase.from(object).select("*").eq("id", id).maybeSingle();
  if (!before) return { message: "El registro no existe o no tienes acceso." };
  const candidate: Record<string, unknown> = { ...before, status };
  if (object === "cases") candidate.is_closed = status === "Cerrado";
  const invalid = await validateRecord(object, candidate, user.id);
  if (invalid) return { message: invalid.message };
  const { data, error } = await supabase.from(object).update({ status }).eq("id", id).select("id");
  if (error) return { message: friendly(error.message) };
  if (!data?.length) return { message: "No tienes permiso para cambiar el estado." };
  await runAutomations(object, "update", id, before as Record<string, unknown>, user.id);
  // Al activar un pedido: oferta de venta en SAP (si administración lo habilitó). Si SAP falla, el
  // pedido queda activado y el error se muestra en el pedido para reintentar.
  let sap: { ok: boolean; message: string } | null = null;
  if (object === "orders" && before.status === "Borrador" && !["Borrador", "Cancelado"].includes(status)) {
    sap = await sendOrderToSapIfEnabled(id);
  }
  revalidatePath("/", "layout");
  if (sap && !sap.ok) return { ok: false, message: `Pedido activado, pero no se creó la oferta en SAP. ${sap.message}` };
  return { ok: true, message: sap?.message };
}

// ---------------------------------------------------------------------------
// Conversión de prospectos
// ---------------------------------------------------------------------------
export async function convertLead(leadId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const mode = str(fd, "account_mode");
  const accountId = mode === "existing" ? str(fd, "account_id") : "";
  if (mode === "existing" && !isUuid(accountId)) return { errors: { account_id: "Elige una cuenta existente" } };
  const createOpp = fd.get("create_opportunity") === "on";
  const stageId = str(fd, "stage_id");
  if (createOpp && !isUuid(stageId)) return { errors: { stage_id: "Elige la etapa" } };
  const ownerId = str(fd, "owner_id");

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("convert_lead", {
    p_lead: leadId,
    p_account_id: accountId || undefined,
    p_account_name: str(fd, "account_name") || undefined,
    p_create_opportunity: createOpp,
    p_opportunity_name: str(fd, "opportunity_name") || undefined,
    p_stage_id: createOpp ? stageId : undefined,
    p_amount: parseAmount(str(fd, "amount")) ?? 0,
    p_close_date: str(fd, "close_date") || undefined,
    p_owner: isUuid(ownerId) ? ownerId : undefined,
  });
  if (error) return { message: friendly(error.message) };
  const result = data as { account_id: string; contact_id: string; opportunity_id: string | null };
  revalidatePath("/", "layout");
  redirect(result.opportunity_id ? `/oportunidades/${result.opportunity_id}` : `/cuentas/${result.account_id}`);
}

/**
 * Cotizar a un prospecto: lo convierte en cuenta (tipo Prospecto) y contacto, sin oportunidad (la crea la cotización
 * al guardarse), y abre la cotización nueva con los dos ya puestos.
 */
export async function quoteLead(leadId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const mode = str(fd, "account_mode");
  const accountId = mode === "existing" ? str(fd, "account_id") : "";
  if (mode === "existing" && !isUuid(accountId)) return { errors: { account_id: "Elige una cuenta existente" } };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("convert_lead", {
    p_lead: leadId,
    p_account_id: accountId || undefined,
    p_account_name: str(fd, "account_name") || undefined,
    p_create_opportunity: false,
  });
  if (error) return { message: friendly(error.message) };
  const result = data as { account_id: string; contact_id: string };
  revalidatePath("/", "layout");
  const qs = new URLSearchParams({ cuenta: result.account_id, contacto: result.contact_id });
  if (str(fd, "seleccion") === "1") qs.set("seleccion", "1");
  redirect(`/cotizaciones/nueva?${qs}`);
}

// ---------------------------------------------------------------------------
// Productos y listas de precios
// ---------------------------------------------------------------------------
export async function saveProductPrice(productId: string, priceBookId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const price = parseAmount(str(fd, "unit_price"));
  if (price === null || price < 0) return { message: "Precio no válido" };
  const supabase = await createClient();
  const { error } = await supabase.from("price_book_entries").upsert(
    { product_id: productId, price_book_id: priceBookId, unit_price: price, is_active: fd.get("is_active") === "on" },
    { onConflict: "price_book_id,product_id" },
  );
  if (error) return { message: friendly(error.message) };
  revalidatePath("/", "layout");
  return { ok: true, message: "Precio guardado" };
}

export async function removeProductPrice(entryId: string, _prev?: FormState, _fd?: FormData): Promise<FormState> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("price_book_entries").delete().eq("id", entryId).select("id");
  if (error) return { message: friendly(error.message) };
  if (!data?.length) return { message: "No tienes permiso para quitar este precio." };
  revalidatePath("/", "layout");
  return { ok: true };
}

// Componentes de un kit: un producto por línea con su cantidad por kit. Agregar uno que ya está cambia su cantidad.
export async function addKitComponent(kitId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const componentId = str(fd, "component_id");
  if (!isUuid(componentId)) return { errors: { component_id: "Elige un producto" } };
  if (componentId === kitId) return { errors: { component_id: "Un kit no puede ser componente de sí mismo." } };
  const quantity = parseAmount(str(fd, "quantity")) ?? 1;
  if (quantity <= 0) return { errors: { quantity: "Cantidad no válida" } };
  const supabase = await createClient();
  const { count } = await supabase.from("product_kit_components").select("id", { count: "exact", head: true }).eq("kit_id", kitId);
  const { error } = await supabase.from("product_kit_components").upsert(
    { kit_id: kitId, component_id: componentId, quantity, sort_order: (count ?? 0) + 1 },
    { onConflict: "kit_id,component_id" },
  );
  if (error) return { message: friendly(error.message) };
  revalidatePath("/", "layout");
  return { ok: true, values: { nonce: crypto.randomUUID() } };
}

export async function removeKitComponent(rowId: string, _prev?: FormState, _fd?: FormData): Promise<FormState> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("product_kit_components").delete().eq("id", rowId).select("id");
  if (error) return { message: friendly(error.message) };
  if (!data?.length) return { message: "No tienes permiso para quitar este componente." };
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function savePriceBook(id: string | null, _prev: FormState, fd: FormData): Promise<FormState> {
  const name = str(fd, "name");
  if (!name) return { message: "Escribe el nombre de la lista" };
  // Tipo: lista de un canal, lista de cliente (se asigna a cuentas) o general. El mercado fija la moneda.
  const kind = str(fd, "kind");
  const isClient = kind === "cliente";
  const channel = !isClient && kind.startsWith("canal:") ? kind.slice(6) : null;
  const market = str(fd, "market") === "Internacional" ? "Internacional" : "Nacional";
  const supabase = await createClient();
  const payload = {
    name, description: str(fd, "description") || null, is_active: id ? fd.get("is_active") === "on" : true,
    channel, is_client_list: isClient, market,
  };
  const result = id
    ? await supabase.from("price_books").update(payload).eq("id", id).select("id").single()
    : await supabase.from("price_books").insert(payload).select("id").single();
  if (result.error) {
    if (result.error.message.includes("price_books_one_per_market_channel")) return { message: `${channel} ya tiene una lista activa en el mercado ${market}.` };
    if (result.error.message.includes("price_books_one_general_per_market")) return { message: `El mercado ${market} ya tiene una lista general activa.` };
    return { message: friendly(result.error.message) };
  }
  revalidatePath("/", "layout");
  return { ok: true, message: id ? "Lista actualizada" : "Lista creada" };
}

// ---------------------------------------------------------------------------
// Cotizaciones
// ---------------------------------------------------------------------------
/** Renueva una cotización vencida: crea otra con fecha de hoy y los precios vigentes; la anterior queda Reemplazada. */
export async function renewQuote(quoteId: string, _prev?: FormState, _fd?: FormData): Promise<FormState> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("renew_quote", { p_quote: quoteId });
  if (error || !data) return { message: friendly(error?.message ?? "No se pudo renovar la cotización") };
  revalidatePath("/", "layout");
  redirect(`/cotizaciones/${data}`);
}

/**
 * Cambiar precios, descuentos o líneas de una cotización ya aprobada exige aprobarla de nuevo: la base rechaza el
 * cambio mientras siga «Aprobada» o «Presentada». En vez de perder lo que la persona escribió, la cotización vuelve
 * a Borrador y el cambio se guarda; queda pendiente enviarla otra vez a aprobación. Devuelve si la devolvió.
 */
type Db = Awaited<ReturnType<typeof createClient>>;
const NEEDS_REAPPROVAL = "envíala de nuevo a aprobación";
async function reopenForChange(supabase: Db, quoteId: string | null | undefined, message: string): Promise<boolean> {
  if (!quoteId || !message.includes(NEEDS_REAPPROVAL)) return false;
  const { data } = await supabase.from("quotes").update({ status: "Borrador" }).eq("id", quoteId)
    .in("status", ["Aprobada", "Presentada"]).select("id");
  return Boolean(data?.length);
}
const reopened = (quoteId: string): never => {
  revalidatePath("/", "layout");
  redirect(`/cotizaciones/${quoteId}?reabierta=1`);
};
const lineQuote = async (supabase: Db, lineId: string) =>
  (await supabase.from("quote_line_items").select("quote_id").eq("id", lineId).maybeSingle()).data?.quote_id as string | undefined;

export async function addQuoteLine(quoteId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const productId = str(fd, "product_id");
  const free = str(fd, "_free") === "1";
  if (!free && !isUuid(productId)) return { errors: { product_id: "Elige un producto" } };
  const quantity = parseAmount(str(fd, "quantity")) ?? 1;
  if (quantity <= 0) return { errors: { quantity: "Cantidad no válida" } };
  const discount = Math.min(100, Math.max(0, parseAmount(str(fd, "discount")) ?? 0));

  const supabase = await createClient();
  // Carpintería de Obra: tipología escrita a mano, con su valor (la base solo la admite en ese tipo de cotización).
  if (free) {
    const line = freeLine(fd);
    if ("errors" in line) return line;
    const { count } = await supabase.from("quote_line_items").select("id", { count: "exact", head: true }).eq("quote_id", quoteId);
    const row = { quote_id: quoteId, ...line, quantity, discount, sort_order: (count ?? 0) + 1 };
    let { error } = await supabase.from("quote_line_items").insert(row);
    if (error && await reopenForChange(supabase, quoteId, error.message)) {
      ({ error } = await supabase.from("quote_line_items").insert(row));
      if (!error) reopened(quoteId);
    }
    if (error) return { message: friendly(error.message) };
    revalidatePath("/", "layout");
    return { ok: true, values: { nonce: crypto.randomUUID() } };
  }
  // Precio de la lista de la cotización; con la lista propia del cliente, un producto no codificado toma el de la
  // lista del canal (la línea queda marcada «No codificado»).
  const [{ data: price, error: priceError }, { data: product }, { count }] = await Promise.all([
    supabase.rpc("quote_line_price", { p_quote: quoteId, p_product: productId }),
    supabase.from("products").select("name").eq("id", productId).maybeSingle(),
    supabase.from("quote_line_items").select("id", { count: "exact", head: true }).eq("quote_id", quoteId),
  ]);
  if (priceError || !price) return { message: priceError ? friendly(priceError.message) : "Cotización no encontrada" };
  const manualPrice = parseAmount(str(fd, "unit_price"));
  const unitPrice = manualPrice ?? (price as { unit_price: number | null }).unit_price;
  if (unitPrice === undefined || unitPrice === null) {
    return { errors: { unit_price: "El producto no tiene precio en la lista de esta cotización; escribe el precio." } };
  }
  const row = {
    quote_id: quoteId,
    product_id: productId,
    description: str(fd, "description") || product?.name || null,
    quantity,
    unit_price: unitPrice,
    discount,
    sort_order: (count ?? 0) + 1,
  };
  let { error } = await supabase.from("quote_line_items").insert(row);
  if (error && await reopenForChange(supabase, quoteId, error.message)) {
    ({ error } = await supabase.from("quote_line_items").insert(row));
    if (!error) reopened(quoteId);
  }
  if (error) return { message: friendly(error.message) };
  revalidatePath("/", "layout");
  // `nonce` permite al formulario reiniciar el buscador de producto tras cada alta.
  return { ok: true, values: { nonce: crypto.randomUUID() } };
}

export async function updateQuoteLine(lineId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const quantity = parseAmount(str(fd, "quantity"));
  const unitPrice = parseAmount(str(fd, "unit_price"));
  const discount = parseAmount(str(fd, "discount")) ?? 0;
  if (!quantity || quantity <= 0 || unitPrice === null || unitPrice < 0 || !(discount >= 0 && discount <= 100)) {
    return { message: "Revisa cantidad, precio y descuento" };
  }
  // Entrega estimada de la línea (entregas por partes); vacía, usa la de la cotización.
  const delivery = str(fd, "delivery_date");
  if (delivery && !/^\d{4}-\d{2}-\d{2}$/.test(delivery)) return { message: "Fecha de entrega no válida" };
  const supabase = await createClient();
  const save = () => supabase.from("quote_line_items")
    .update({ quantity, unit_price: unitPrice, discount, ...(fd.has("delivery_date") ? { delivery_date: delivery || null } : {}) }).eq("id", lineId).select("id");
  let { data, error } = await save();
  if (error) {
    const quoteId = await lineQuote(supabase, lineId);
    if (await reopenForChange(supabase, quoteId, error.message)) {
      ({ data, error } = await save());
      if (!error && data?.length) reopened(quoteId!);
    }
  }
  if (error) return { message: friendly(error.message) };
  if (!data?.length) return { message: "No tienes permiso para editar esta línea." };
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Entregas parciales: parte toda la cotización en `parts` entregas (cada producto en una línea por entrega, fechas
 * cada 30 días desde la «Entrega estimada», sobrante a la última). Con 1, vuelve a una sola entrega.
 */
export async function splitQuoteDeliveries(quoteId: string, parts: number, _prev?: FormState, _fd?: FormData): Promise<FormState> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("split_quote_deliveries", { p_quote: quoteId, p_parts: parts });
  if (error) return { message: friendly(error.message) };
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Separa una entrega en su propia cotización (misma información, precios, descuentos y aprobación). Con `accept`,
 * además la marca Aceptada: es el caso «el cliente aprobó solo esta entrega». Abre la cotización nueva.
 */
export async function separateDelivery(quoteId: string, date: string, accept: boolean, _prev?: FormState, _fd?: FormData): Promise<FormState> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { message: "Fecha de entrega no válida" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("separate_quote_delivery", { p_quote: quoteId, p_date: date, p_accept: accept });
  if (error || !data) return { message: friendly(error?.message ?? "No se pudo separar la entrega") };
  revalidatePath("/", "layout");
  redirect(`/cotizaciones/${data}?separada=${accept ? "aceptada" : "1"}`);
}

/** Cambia la fecha de una entrega: todas las líneas que tenían esa fecha pasan a la nueva. */
export async function moveDelivery(quoteId: string, from: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const to = str(fd, "delivery_date");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(to) || !/^\d{4}-\d{2}-\d{2}$/.test(from)) return { message: "Fecha de entrega no válida" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("quote_line_items").update({ delivery_date: to }).eq("quote_id", quoteId).eq("delivery_date", from).select("id");
  if (error) return { message: friendly(error.message) };
  if (!data?.length) return { message: "No tienes permiso para editar esta cotización." };
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function removeQuoteLine(lineId: string, _prev?: FormState, _fd?: FormData): Promise<FormState> {
  const supabase = await createClient();
  const quoteId = await lineQuote(supabase, lineId);
  const remove = () => supabase.from("quote_line_items").delete().eq("id", lineId).select("id");
  let { data, error } = await remove();
  if (error && await reopenForChange(supabase, quoteId, error.message)) {
    ({ data, error } = await remove());
    if (!error && data?.length) reopened(quoteId!);
  }
  if (error) return { message: friendly(error.message) };
  if (!data?.length) return { message: "No tienes permiso para quitar esta línea." };
  revalidatePath("/", "layout");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Miembros de campaña
// ---------------------------------------------------------------------------
export async function addCampaignMember(campaignId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const contactId = str(fd, "contact_id");
  const leadId = str(fd, "lead_id");
  if (!isUuid(contactId) && !isUuid(leadId)) return { message: "Elige un contacto o un prospecto" };
  const status = CAMPAIGN_MEMBER_STATUSES.includes(str(fd, "status")) ? str(fd, "status") : "Enviado";
  const supabase = await createClient();
  const { error } = await supabase.from("campaign_members").insert({
    campaign_id: campaignId,
    contact_id: isUuid(contactId) ? contactId : null,
    lead_id: isUuid(contactId) ? null : leadId,
    status,
  });
  if (error) return { message: friendly(error.message) };
  revalidatePath("/", "layout");
  return { ok: true, message: "Miembro agregado", values: { nonce: crypto.randomUUID() } };
}

export async function setMemberStatus(memberId: string, status: string): Promise<FormState> {
  if (!CAMPAIGN_MEMBER_STATUSES.includes(status)) return { message: "Estado no válido" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("campaign_members").update({ status }).eq("id", memberId).select("id");
  if (error) return { message: friendly(error.message) };
  if (!data?.length) return { message: "No tienes permiso para editar la campaña." };
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function removeCampaignMember(memberId: string, _prev?: FormState, _fd?: FormData): Promise<FormState> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("campaign_members").delete().eq("id", memberId).select("id");
  if (error) return { message: friendly(error.message) };
  if (!data?.length) return { message: "No tienes permiso para editar la campaña." };
  revalidatePath("/", "layout");
  return { ok: true };
}
