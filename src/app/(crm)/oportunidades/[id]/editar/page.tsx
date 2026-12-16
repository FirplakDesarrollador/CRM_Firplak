import type { Metadata } from "next";
import { RecordFormPage } from "@/components/records/RecordFormPage";
import { Alert } from "@/components/ui/Alert";
import { Tr } from "@/components/ui/Tr";
import { canSystem } from "@/lib/permissions";
import { requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Editar oportunidad" };

export default async function EditOpportunityPage({ params }: PageProps<"/oportunidades/[id]/editar">) {
  const [user, { id }] = await Promise.all([requireUser(), params]);
  // Con cotizaciones o pedidos, la cuenta ya no se cambia a la ligera (la base lo impide): se avisa antes de intentarlo.
  const supabase = await createClient();
  const [{ data: quotes }, { count: orders }] = await Promise.all([
    supabase.from("quotes").select("status").eq("opportunity_id", id),
    supabase.from("orders").select("id", { count: "exact", head: true }).eq("opportunity_id", id),
  ]);
  const issued = (quotes ?? []).some((q) => q.status !== "Borrador") || (orders ?? 0) > 0;
  const tied = (quotes ?? []).length > 0 || (orders ?? 0) > 0;
  const note = !tied ? null
    : issued ? "Esta oportunidad ya tiene cotizaciones presentadas o pedidos: la cuenta no se puede cambiar. Si corresponde a otro cliente, crea una oportunidad nueva."
    : canSystem(user.access, "manage_customers") ? "Esta oportunidad tiene cotizaciones en borrador: si cambias la cuenta, pasan a la cuenta nueva con sus datos de facturación. Solo se puede a una cuenta del mismo mercado y canal."
    : "Esta oportunidad ya tiene cotizaciones: no puedes cambiarle la cuenta. Si quedó mal, pídele el cambio a quien administra los clientes.";
  return (
    <RecordFormPage object="opportunities" user={user} id={id}
      extra={note ? <div key="cuenta-fija" data-testid="cuenta-fija"><Alert tone="info"><Tr>{note}</Tr></Alert></div> : undefined} />
  );
}
