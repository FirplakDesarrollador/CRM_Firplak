"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { canSystem } from "@/lib/permissions";
import type { FormState } from "@/lib/records/form";
import { getSapSettings, sapSourceOf } from "./settings";

/** Tope de clientes en una importación (el agente los lee de SAP uno por uno). */
const MAX_CUSTOMERS = 200;

export type SapCustomerRow = {
  card_code: string; name: string | null; channel: string | null; zone: string | null; territory: string | null;
  cost_center: string | null; account_id: string | null; account_name: string | null;
};
export type CustomerImportState = FormState & { requestId?: string; pending?: boolean };

/** Importar clientes es de quien maneja los clientes (pasa prospectos a Cliente) o de la administración. */
async function customerManager() {
  const user = await getCurrentUser();
  return user && (canSystem(user.access, "manage_customers") || canSystem(user.access, "customize")) ? user : null;
}

/** Clientes del maestro de SAP (la copia que trae el agente) cuyo código, NIT o nombre contiene el texto. */
export async function searchSapCustomers(text: string): Promise<{ rows: SapCustomerRow[]; truncated: boolean; message?: string }> {
  if (!(await customerManager())) return { rows: [], truncated: false, message: "Tu perfil no puede importar clientes desde SAP." };
  const q = text.trim();
  if (q.length < 3) return { rows: [], truncated: false };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("sap_search_customers", { p_text: q, p_limit: 101 });
  if (error) return { rows: [], truncated: false, message: error.message };
  const rows = (data ?? []) as SapCustomerRow[];
  return { rows: rows.slice(0, 100), truncated: rows.length > 100 };
}

/** Pide al agente de SAP que traiga los clientes marcados y cree o complete sus cuentas. */
export async function importSapCustomers(_prev: CustomerImportState, fd: FormData): Promise<CustomerImportState> {
  if (!(await customerManager())) return { message: "Tu perfil no puede importar clientes desde SAP." };
  const codes = [...new Set(fd.getAll("code").map((c) => String(c).trim().toUpperCase()).filter((c) => c && c.length <= 50))];
  if (!codes.length) return { message: "Marca al menos un cliente de la lista para importarlo." };
  if (codes.length > MAX_CUSTOMERS) return { message: `Marca máximo ${MAX_CUSTOMERS} clientes por importación.` };
  if (sapSourceOf(await getSapSettings()) !== "agent") return { message: "La importación de clientes funciona con el agente de SAP: actívalo como origen en Configuración → SAP." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("sap_requests")
    .insert({ kind: "customer_import", params: { codes, with_contacts: fd.get("with_contacts") === "on" } }).select("id").single();
  if (error) return { message: error.message };
  return { ok: true, pending: true, requestId: data.id, message: "Enviado al agente de SAP: lo atiende en menos de un minuto…" };
}

/** Estado de una importación de clientes pedida al agente. */
export async function checkCustomerImport(id: string): Promise<CustomerImportState> {
  if (!(await customerManager())) return { message: "Tu perfil no puede importar clientes desde SAP." };
  const supabase = await createClient();
  const { data: r } = await supabase.from("sap_requests").select("kind, status, result, error").eq("id", id).maybeSingle();
  if (!r || r.kind !== "customer_import") return { message: "La solicitud ya no existe." };
  if (r.status === "pending" || r.status === "running") {
    return { ok: true, pending: true, requestId: id, message: r.status === "running" ? "El agente está consultando SAP…" : "Enviado al agente de SAP: lo atiende en menos de un minuto…" };
  }
  if (r.status === "error") return { message: `SAP no respondió: ${r.error ?? "error desconocido"}` };
  const res = (r.result ?? {}) as { total?: number; created?: number; updated?: number; contacts?: number; linked?: number; errors?: string[] };
  revalidatePath("/cuentas");
  const contacts = !res.contacts ? "" : ` ${res.contacts === 1 ? "Se agregó 1 contacto." : `Se agregaron ${res.contacts} contactos.`}`;
  const linked = !res.linked ? "" : ` ${res.linked === 1 ? "1 quedó como sucursal de su cuenta principal." : `${res.linked} quedaron como sucursales de su cuenta principal.`}`;
  const base = `${res.total ?? 0} clientes leídos de SAP: ${res.created ?? 0} cuentas creadas y ${res.updated ?? 0} completadas.${contacts}${linked}`;
  return res.errors?.length ? { message: `${base} Errores: ${res.errors.slice(0, 3).join(" · ")}` } : { ok: true, message: base };
}
