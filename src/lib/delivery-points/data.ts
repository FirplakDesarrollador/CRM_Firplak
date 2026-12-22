import "server-only";
import { createClient } from "@/lib/supabase/server";
import { DISTRIBUTION_CHANNEL } from "@/lib/objects/picklists";

/** Tienda, sala o punto de venta de una cuenta, para decir a cuál fue una visita. */
export type VisitPoint = { id: string; name: string; city: string; point_type: string };

/**
 * Puntos entre los que una visita a esa cuenta debe elegir: los activos de una cuenta del Canal Distribución.
 * Vacío si la cuenta es de otro canal o aún no tiene puntos creados (ahí la visita no pide punto).
 */
export async function getVisitPoints(accountId: string | null | undefined): Promise<VisitPoint[]> {
  if (!accountId) return [];
  const supabase = await createClient();
  const { data: account } = await supabase.from("accounts").select("industry").eq("id", accountId).maybeSingle();
  if (account?.industry !== DISTRIBUTION_CHANNEL) return [];
  const { data } = await supabase.from("account_delivery_points").select("id, name, city, point_type")
    .eq("account_id", accountId).eq("is_active", true).order("name");
  return data ?? [];
}
