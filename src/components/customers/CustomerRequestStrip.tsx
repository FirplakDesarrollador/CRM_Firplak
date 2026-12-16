import { UserCheck } from "lucide-react";
import { ActionForm } from "@/components/ui/ActionForm";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { Fmt } from "@/components/ui/Fmt";
import { Tr } from "@/components/ui/Tr";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import { requestCustomer } from "@/lib/customers/actions";

/** Última solicitud de creación como cliente de la cuenta. Una lectura por petición: la ficha la adelanta. */
export const lastCustomerRequest = cache(async (accountId: string) => {
  const supabase = await createClient();
  const { data } = await supabase.from("customer_requests")
    .select("id, status, note, requested_at, decided_at, decision_note, requester:profiles!customer_requests_requested_by_fkey(full_name)")
    .eq("account_id", accountId).order("requested_at", { ascending: false }).limit(1).maybeSingle();
  return data;
});

/**
 * En una cuenta que todavía no es Cliente: el botón para pedir su creación como cliente, o el estado de la solicitud.
 * Quien maneja los clientes no lo necesita: cambia el tipo y escribe el Código SAP al editar la cuenta.
 */
export async function CustomerRequestStrip({ accountId, accountType, canRequest, managesCustomers }: {
  accountId: string; accountType: string | null; canRequest: boolean; managesCustomers: boolean;
}) {
  if (accountType === "Cliente") return null;
  const [t, last] = await Promise.all([getT(), lastCustomerRequest(accountId)]);
  const requester = (last?.requester as { full_name?: string | null } | null)?.full_name ?? "";
  if (last?.status === "pending") {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-4 py-2.5 text-sm" data-testid="solicitud-cliente">
        <span className="badge badge-warning"><Tr>Solicitud de cliente pendiente</Tr></span>
        <span className="text-muted">{requester} · <Fmt datetime={last.requested_at} />{last.note ? ` · “${last.note}”` : ""}</span>
        {managesCustomers && <a href="/aprobaciones#clientes" className="link"><Tr>Atenderla</Tr></a>}
      </div>
    );
  }
  if (managesCustomers || !canRequest) return null;
  return (
    <div className="border-t border-line px-4 py-2.5 text-sm" data-testid="solicitud-cliente">
      {last?.status === "rejected" && (
        <p className="mb-2 text-danger"><Tr>La solicitud anterior no se aprobó:</Tr> {last.decision_note}</p>
      )}
      <ActionForm action={requestCustomer.bind(null, accountId)} className="flex flex-wrap items-center gap-2">
        <input name="note" className="input min-w-[12rem] flex-1" maxLength={300} aria-label={t("Nota para quien crea el cliente")} placeholder={t("Nota para quien crea el cliente (opcional)")} />
        <SubmitButton className="btn btn-sm" pendingText="Enviando…"><UserCheck size={14} /> <Tr>Solicitar creación como cliente</Tr></SubmitButton>
      </ActionForm>
      <p className="mt-1 text-xs text-muted"><Tr>Quien coordina los clientes la revisa, le asigna el Código SAP y la pasa a Cliente.</Tr></p>
    </div>
  );
}
