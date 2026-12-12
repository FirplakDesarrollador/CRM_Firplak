"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { canSystem } from "@/lib/permissions";
import type { FormState } from "@/lib/records/form";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
/** Deja el mensaje de la base sin su prefijo técnico. */
const friendly = (message: string) => message.replace(/^.*?:\s*(?=[A-ZÁÉÍÓÚÑ«])/, "");

/** El asesor pide que una cuenta Prospecto pase a Cliente: le llega a quien maneja los clientes. */
export async function requestCustomer(accountId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const supabase = await createClient();
  const { error } = await supabase.from("customer_requests").insert({ account_id: accountId, note: str(fd, "note") || null });
  if (error) {
    return { message: error.message.includes("customer_requests_one_pending") ? "Esta cuenta ya tiene una solicitud pendiente."
      : error.message.includes("row-level security") ? "No se puede solicitar: la cuenta ya es Cliente o no tienes acceso a ella." : friendly(error.message) };
  }
  revalidatePath(`/cuentas/${accountId}`);
  revalidatePath("/aprobaciones");
  return { ok: true, message: "Solicitud enviada. Te avisamos cuando la atiendan." };
}

/** Quien maneja los clientes atiende la solicitud: la aprueba con el Código SAP o la rechaza con el motivo. */
export async function resolveCustomerRequest(requestId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!canSystem(user.access, "manage_customers")) return { message: "Tu perfil no puede atender solicitudes de creación de cliente." };
  const approve = str(fd, "decision") === "approve";
  const supabase = await createClient();
  const { error } = await supabase.rpc("resolve_customer_request", {
    p_request: requestId, p_approve: approve, p_sap_card_code: str(fd, "sap_card_code") || undefined, p_note: str(fd, "note") || undefined,
    p_confirm_unit: fd.get("confirm_unit") === "on",
  });
  if (error) return { message: friendly(error.message) };
  revalidatePath("/", "layout");
  return { ok: true, message: approve ? "La cuenta ya es Cliente." : "Solicitud rechazada. Se le avisó a quien la pidió." };
}
