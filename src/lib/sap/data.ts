import "server-only";
import { createClient } from "@/lib/supabase/server";
import { odataString, sapConfigured, sapGet, SapError } from "./client";
import { getSapSource } from "./settings";

import type { SapCustomerSummary, SapDocument, SapItem, SapPartner } from "./types";

export type { SapCustomerSummary, SapDocument, SapItem, SapPartner } from "./types";

/** El agente todavía no ha traído este código (cuenta o producto recién vinculado). */
export class SapPending extends Error {
  constructor() { super("Aún no se ha traído de SAP"); }
}

/** Resumen de un cliente en SAP: socio de negocio, pedidos abiertos, entregas sin facturar, facturas abiertas y las diez más recientes. */
export async function getCustomerSummary(cardCode: string): Promise<SapCustomerSummary | null> {
  if ((await getSapSource()) === "agent") {
    const supabase = await createClient();
    const { data: row, error } = await supabase.from("sap_partners").select("data, synced_at").eq("card_code", cardCode).maybeSingle();
    if (error) throw new SapError(500, error.message);
    if (!row) throw new SapPending();
    // Las copias anteriores a las entregas no traen esa lista.
    if (!row.data) return null;
    const copy = row.data as unknown as SapCustomerSummary;
    return { ...copy, deliveries: copy.deliveries ?? [], syncedAt: row.synced_at };
  }
  const code = odataString(cardCode);
  let partner: SapPartner;
  let contacts = new Map<number, string>();
  try {
    const { ContactEmployees, ...rest } = await sapGet<SapPartner & { ContactEmployees?: { InternalCode: number; Name?: string | null }[] }>(`/BusinessPartners(${code})?$select=CardCode,CardName,FederalTaxID,Phone1,EmailAddress,CurrentAccountBalance,OpenOrdersBalance,OpenDeliveryNotesBalance,CreditLimit,Currency,ContactEmployees`);
    partner = rest;
    contacts = new Map((ContactEmployees ?? []).map((c) => [c.InternalCode, String(c.Name ?? "").trim()]));
  } catch (e) {
    if (e instanceof SapError && e.status === 404) return null;
    throw e;
  }
  // «PaidToDate» solo existe en las facturas: SAP rechaza la consulta de pedidos si se le pide.
  const docSelect = (extra = "") => `$select=DocEntry,DocNum,DocDate,DocDueDate,DocTotal,DocTotalFc,VatSumFc,DocCurrency,DocumentStatus,Cancelled,NumAtCard,U_TipoPedidos,ContactPersonCode${extra}&$orderby=DocDate desc&$top=10`;
  // Todos los pedidos abiertos; todas las facturas abiertas (para que el vencido sea exacto) y las diez más recientes.
  const all = docSelect(",VatSum").replace("&$top=10", "&$top=200");
  const allInvoices = docSelect(",VatSum,PaidToDate,PaidToDateFC").replace("&$top=10", "&$top=200");
  type Raw = SapDocument & { U_TipoPedidos?: string | null; ContactPersonCode?: number | null };
  // Nombres de los tipos de pedido (tabla de usuario); si no se puede leer, queda el código.
  const types = await sapGet<{ value: { Code: string; Name?: string | null }[] }>("/U_FIR_TIPOPEDIDOS")
    .then((r) => new Map(r.value.map((x) => [String(x.Code), String(x.Name ?? x.Code).trim()])), () => new Map<string, string>());
  const tag = ({ U_TipoPedidos, ContactPersonCode, ...d }: Raw): SapDocument => ({
    ...d,
    OrderType: U_TipoPedidos == null || U_TipoPedidos === "" ? null : types.get(String(U_TipoPedidos)) ?? String(U_TipoPedidos),
    ContactPerson: (ContactPersonCode != null && contacts.get(ContactPersonCode)) || null,
  });
  const [orders, deliveries, open, recent] = await Promise.all([
    sapGet<{ value: Raw[] }>(`/Orders?$filter=CardCode eq ${code} and DocumentStatus eq 'bost_Open'&${all}`),
    sapGet<{ value: Raw[] }>(`/DeliveryNotes?$filter=CardCode eq ${code} and DocumentStatus eq 'bost_Open' and Cancelled eq 'tNO'&${all}`),
    sapGet<{ value: Raw[] }>(`/Invoices?$filter=CardCode eq ${code} and DocumentStatus eq 'bost_Open' and Cancelled eq 'tNO'&${allInvoices}`),
    sapGet<{ value: Raw[] }>(`/Invoices?$filter=CardCode eq ${code} and Cancelled eq 'tNO'&${docSelect(",VatSum,PaidToDate,PaidToDateFC")}`),
  ]);
  const byEntry = new Map([...open.value, ...recent.value].map((d) => [d.DocEntry, d]));
  const invoices = [...byEntry.values()].sort((a, b) => b.DocDate.localeCompare(a.DocDate));
  // En vivo no se traen las líneas de los pedidos (eso lo hace el agente).
  return { partner, orders: orders.value.map(tag), deliveries: deliveries.value.map(tag), invoices: invoices.map(tag) };
}

export async function getItem(itemCode: string): Promise<(SapItem & { syncedAt?: string }) | null> {
  if ((await getSapSource()) === "agent") {
    const supabase = await createClient();
    const { data: row, error } = await supabase.from("sap_items").select("data, synced_at").eq("item_code", itemCode).maybeSingle();
    if (error) throw new SapError(500, error.message);
    if (!row) throw new SapPending();
    return row.data ? { ...(row.data as unknown as SapItem), syncedAt: row.synced_at } : null;
  }
  try {
    return await sapGet<SapItem>(`/Items(${odataString(itemCode)})?$select=ItemCode,ItemName,QuantityOnStock,QuantityOrderedByCustomers,QuantityOrderedFromVendors,SalesUnit,ItemPrices,ItemWarehouseInfoCollection`);
  } catch (e) {
    if (e instanceof SapError && e.status === 404) return null;
    throw e;
  }
}

export { invoiceStatus } from "./account-money";

/** ¿Hay de dónde mostrar información de SAP? En vivo exige las credenciales; la copia del agente, no. */
export async function sapAvailable() {
  return (await getSapSource()) === "agent" || sapConfigured();
}
