import { Alert } from "@/components/ui/Alert";
import { Tr } from "@/components/ui/Tr";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

/** A quién le corresponde un canal, mercado y zona o país. Una lectura por petición: la ficha la adelanta. */
export const territoryOwners = cache(async (channel: string, market: string | null, zone: string | null, department: string | null, country: string | null) => {
  const supabase = await createClient();
  const { data } = await supabase.rpc("territory_owners", {
    p_channel: channel, p_market: market ?? "Nacional", p_zone: zone ?? "", p_department: department ?? "", p_country: country ?? "",
  });
  return data ?? [];
});

/**
 * Sugerencia de responsable según los territorios (Configuración → Territorios): si el cliente o prospecto está a
 * cargo de alguien a quien no le corresponde su canal, mercado y zona o país, dice a quién sí. No cambia nada: el
 * responsable se cambia editando el registro. La ve también el asesor que lo creó fuera de su territorio.
 */
export async function TerritoryHint({ channel, market, zone, department, country, ownerId, prospect = false }: {
  channel: string | null; market: string | null; zone: string | null; department: string | null; country: string | null; ownerId: string | null;
  /** Es un prospecto: se puede trabajar fuera del territorio, y se recuerda que al pasar a Cliente se puede reasignar. */
  prospect?: boolean;
}) {
  if (!channel) return null;
  const owners = await territoryOwners(channel, market, zone, department, country);
  if (owners.length === 0 || owners.some((o) => o.user_id === ownerId)) return null;
  return (
    <div className="border-t border-line px-5 py-3">
      <Alert tone="info">
        <Tr>Según los territorios, le corresponde a</Tr> {owners.map((o) => o.full_name).join(", ")}.
        {prospect && <> <Tr>Puedes trabajarlo como prospecto; al pasarlo a Cliente, la administración puede reasignarlo.</Tr></>}
      </Alert>
    </div>
  );
}
