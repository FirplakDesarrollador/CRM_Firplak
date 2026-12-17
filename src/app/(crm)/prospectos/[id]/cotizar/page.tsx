import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { ObjectIcon } from "@/components/ui/icons";
import { createClient } from "@/lib/supabase/server";
import { getRecordAccess } from "@/lib/records/data";
import { can } from "@/lib/permissions";
import { requireUser } from "@/lib/session";
import { Tr } from "@/components/ui/Tr";
import { QuoteLeadForm } from "./QuoteLeadForm";

export const metadata: Metadata = { title: "Cotizar a un prospecto" };

/**
 * Cotizar a un prospecto en un paso: confirma la cuenta (nueva, como Prospecto, o una que ya exista), lo convierte y
 * abre la cotización con la cuenta y el contacto puestos. El formulario completo sigue en «Convertir».
 */
export default async function QuoteLeadPage({ params, searchParams }: PageProps<"/prospectos/[id]/cotizar">) {
  const [user, { id }, sp] = await Promise.all([requireUser(), params, searchParams]);
  const supabase = await createClient();
  const { data: lead } = await supabase.from("leads")
    .select("id, full_name, company, owner_id, is_converted, converted_account_id, converted_contact_id").eq("id", id).maybeSingle();
  if (!lead) notFound();
  const seleccion = sp.seleccion === "1";
  // Ya convertido: la cotización sale directo sobre su cuenta.
  if (lead.is_converted) {
    if (!lead.converted_account_id || !can(user.access, "quotes", "create")) redirect(`/prospectos/${id}`);
    const qs = new URLSearchParams({ cuenta: lead.converted_account_id });
    if (lead.converted_contact_id) qs.set("contacto", lead.converted_contact_id);
    if (seleccion) qs.set("seleccion", "1");
    redirect(`/cotizaciones/nueva?${qs}`);
  }
  const { canEdit } = await getRecordAccess("leads", lead.owner_id, lead.id);
  if (!canEdit || !can(user.access, "accounts", "create") || !can(user.access, "contacts", "create") || !can(user.access, "quotes", "create")) {
    redirect(`/prospectos/${id}`);
  }
  const { data: matches } = await supabase.from("accounts").select("id, name, billing_city")
    .ilike("name", `%${lead.company.replace(/[%_,()]/g, " ").slice(0, 40)}%`).limit(5);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Link href={`/prospectos/${id}`} className="inline-flex items-center gap-1 text-sm font-medium text-muted no-underline hover:text-ink">
        <ChevronLeft size={16} /> <Tr>Volver al prospecto</Tr>
      </Link>
      <div className="flex items-center gap-3">
        <ObjectIcon object="quotes" />
        <h1 className="text-xl font-medium"><Tr>Cotizar a</Tr> {lead.full_name} · {lead.company}</h1>
      </div>
      <QuoteLeadForm
        leadId={id}
        company={lead.company}
        contactName={lead.full_name ?? lead.company}
        seleccion={seleccion}
        matches={(matches ?? []).map((m) => ({ id: m.id, name: m.name, city: m.billing_city }))}
      />
    </div>
  );
}
