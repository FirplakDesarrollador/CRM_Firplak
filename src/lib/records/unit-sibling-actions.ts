"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import type { FormState } from "./form";
import { friendlyError } from "./persist";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Crea (o enlaza) la sucursal del cliente en la otra unidad de negocio, con los contactos elegidos compartidos. */
export async function createUnitSibling(accountId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const contacts = formData.getAll("contacts").map(String).filter((id) => UUID.test(id));
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_unit_sibling", { p_account: accountId, p_contacts: contacts });
  if (error || !data) return { message: friendlyError(error?.message ?? "No se pudo crear la sucursal.") };
  revalidatePath("/", "layout");
  redirect(`/cuentas/${data}`);
}

/** Pasa la oportunidad, con sus cotizaciones, a la sucursal del cliente en la otra unidad de negocio. */
export async function moveOpportunityToSibling(opportunityId: string, _prev: FormState, _formData: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const supabase = await createClient();
  const { error } = await supabase.rpc("move_opportunity_to_sibling", { p_opp: opportunityId });
  if (error) return { message: friendlyError(error.message) };
  revalidatePath("/", "layout");
  return { ok: true, message: "Oportunidad trasladada" };
}
