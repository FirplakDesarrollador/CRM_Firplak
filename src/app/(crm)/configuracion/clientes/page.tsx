import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/ui/ActionForm";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { Tr } from "@/components/ui/Tr";
import { createClient } from "@/lib/supabase/server";
import { INDUSTRIES } from "@/lib/objects/picklists";
import { canSystem } from "@/lib/permissions";
import { requireUser } from "@/lib/session";
import { saveCustomerHandlers } from "../actions";

export const metadata: Metadata = { title: "Creación de clientes" };

const NO_CHANNEL = "Sin canal";

/**
 * Quién atiende las solicitudes de creación de cliente de cada canal. Solo se puede nombrar a quien tiene el permiso
 * «Pasar cuentas a Cliente y asignar el Código SAP». Un canal sin nadie nombrado lo atiende cualquiera con el permiso.
 */
export default async function CustomerHandlersPage() {
  const me = await requireUser();
  if (!canSystem(me.access, "customize")) redirect("/configuracion");
  const supabase = await createClient();
  const [{ data: users }, { data: rows }] = await Promise.all([
    supabase.from("profiles").select("id, full_name, email, is_active, permission:permission_profiles(name, is_admin, permissions)").eq("is_active", true).order("full_name"),
    supabase.from("customer_request_handlers").select("channel, user_id"),
  ]);
  type Perm = { name: string; is_admin: boolean; permissions: { system?: { manage_customers?: boolean } } | null } | null;
  const eligible = (users ?? []).filter((u) => {
    const p = u.permission as unknown as Perm;
    return p?.is_admin || p?.permissions?.system?.manage_customers;
  });
  const chosen = new Set((rows ?? []).map((r) => `${r.channel}|${r.user_id}`));
  const channels = [...INDUSTRIES, NO_CHANNEL];

  return (
    <>
      <div>
        <h1 className="text-xl font-medium"><Tr>Creación de clientes</Tr></h1>
        <p className="max-w-[75ch] text-sm text-muted">
          <Tr>Cuando un asesor pide pasar una cuenta a Cliente, la solicitud le llega a quien atiende el canal de esa cuenta. Marca aquí quién atiende cada canal. Un canal sin nadie marcado lo atiende cualquiera que tenga el permiso «Pasar cuentas a Cliente y asignar el Código SAP». La administración siempre ve todas las solicitudes en Aprobaciones.</Tr>
        </p>
      </div>
      {eligible.length === 0 ? <p className="card p-5 text-sm text-muted"><Tr>Ningún usuario activo tiene el permiso de pasar cuentas a Cliente: actívalo en Perfiles de permisos.</Tr></p> : (
        <ActionForm action={saveCustomerHandlers} className="space-y-4">
          {channels.map((channel) => (
            <fieldset key={channel} className="card p-5" data-testid="encargados-del-canal">
              <legend className="card-title float-left mb-3 w-full">{channel}</legend>
              <div className="clear-both grid gap-x-6 gap-y-2 sm:grid-cols-2 xl:grid-cols-3">
                {eligible.map((u) => (
                  <label key={u.id} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="handler" value={`${channel}|${u.id}`} defaultChecked={chosen.has(`${channel}|${u.id}`)} className="h-4 w-4 accent-[var(--brand)]" />
                    <span>{u.full_name || u.email} <span className="text-xs text-muted">· {(u.permission as unknown as Perm)?.name}</span></span>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <div><SubmitButton pendingText="Guardando…"><Tr>Guardar</Tr></SubmitButton></div>
        </ActionForm>
      )}
    </>
  );
}
