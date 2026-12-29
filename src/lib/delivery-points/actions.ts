"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { FormState } from "@/lib/records/form";
import { POINT_TYPES } from "@/lib/objects/picklists";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

function friendly(message: string) {
  if (message.includes("no es un departamento")) return message;
  if (message.includes("row-level security") || message.includes("42501")) return "No tienes permiso para cambiar los puntos de entrega de esta cuenta.";
  return message;
}

/** Datos de un punto de entrega (tienda, sala o CEDI) tal como llegan del formulario. */
function read(fd: FormData) {
  const name = str(fd, "name");
  const address = str(fd, "address");
  const city = str(fd, "city");
  const contact = str(fd, "contact_id");
  if (!name || !address || !city) return { error: "Escribe el nombre, la dirección y la ciudad del punto de entrega." } as const;
  if (contact && !isUuid(contact)) return { error: "Contacto no válido" } as const;
  const type = str(fd, "point_type") || POINT_TYPES[0];
  if (!POINT_TYPES.includes(type)) return { error: "Tipo de punto no válido" } as const;
  return {
    values: {
      name: name.slice(0, 120), address: address.slice(0, 240), city: city.slice(0, 120), department: str(fd, "department").slice(0, 80) || null, contact_id: contact || null,
      point_type: type, sap_code: str(fd, "sap_code").slice(0, 40) || null, is_default: fd.get("is_default") === "on",
    },
  } as const;
}

export async function addDeliveryPoint(accountId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const parsed = read(fd);
  if ("error" in parsed) return { message: parsed.error };
  const supabase = await createClient();
  const { error } = await supabase.from("account_delivery_points").insert({ account_id: accountId, ...parsed.values });
  if (error) return { message: friendly(error.message) };
  revalidatePath(`/cuentas/${accountId}`);
  return { ok: true, message: "Punto de entrega agregado." };
}

export async function updateDeliveryPoint(accountId: string, pointId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const parsed = read(fd);
  if ("error" in parsed) return { message: parsed.error };
  const supabase = await createClient();
  const { data, error } = await supabase.from("account_delivery_points").update(parsed.values).eq("id", pointId).eq("account_id", accountId).select("id");
  if (error) return { message: friendly(error.message) };
  if (!data?.length) return { message: "No tienes permiso para cambiar los puntos de entrega de esta cuenta." };
  revalidatePath(`/cuentas/${accountId}`);
  return { ok: true, message: "Guardado." };
}

/** Quita un punto de entrega. Las cotizaciones y los pedidos que lo usaron conservan la dirección que ya tenían. */
export async function removeDeliveryPoint(accountId: string, pointId: string, _prev?: FormState, _fd?: FormData): Promise<FormState> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("account_delivery_points").delete().eq("id", pointId).eq("account_id", accountId).select("id");
  if (error) return { message: friendly(error.message) };
  if (!data?.length) return { message: "No tienes permiso para cambiar los puntos de entrega de esta cuenta." };
  revalidatePath(`/cuentas/${accountId}`);
  return { ok: true };
}
