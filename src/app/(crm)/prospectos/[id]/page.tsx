import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRightLeft, Mail, Pencil, Phone, FileText } from "lucide-react";
import { RecordLayout } from "@/components/records/RecordLayout";
import { TerritoryHint } from "@/components/territories/TerritoryHint";
import { StatusPath } from "@/components/records/StatusPath";
import { DeleteButton } from "@/components/records/DeleteButton";
import { Alert } from "@/components/ui/Alert";
import { getActivitiesFor } from "@/components/activities/data";
import { getObjectDef, getRecord, getRecordAccess, getUsers } from "@/lib/records/data";
import { createClient } from "@/lib/supabase/server";
import { LEAD_STATUSES } from "@/lib/objects/picklists";
import { can } from "@/lib/permissions";

import { requireUser } from "@/lib/session";

import { Tr } from "@/components/ui/Tr";
import { Fmt } from "@/components/ui/Fmt";
export const metadata: Metadata = { title: "Prospecto" };

type Rel = { id: string; name?: string; full_name?: string } | null;

export default async function LeadDetailPage({ params, searchParams }: PageProps<"/prospectos/[id]">) {
  const [user, { id }, sp] = await Promise.all([requireUser(), params, searchParams]);
  const def = await getObjectDef("leads");
  const row = await getRecord(def, id);
  if (!row) notFound();

  const supabase = await createClient();
  const [access, users, activities, { data: memberships }] = await Promise.all([
    getRecordAccess("leads", row.owner_id as string | null, row.id),
    getUsers(),
    getActivitiesFor({ lead_id: id }),
    supabase.from("campaign_members").select("id, status, created_at, campaign:campaigns!campaign_members_campaign_id_fkey(id, name, status)").eq("lead_id", id),
  ]);
  const converted = Boolean(row.is_converted);
  const canConvert = !converted && access.canEdit && can(user.access, "accounts", "create") && can(user.access, "contacts", "create");
  // Cotizarle lo convierte en cuenta y contacto y abre la cotización: pide lo mismo que convertir, más crear cotizaciones.
  const canQuote = canConvert && can(user.access, "quotes", "create");
  const status = String(row.status);

  return (
    <RecordLayout
      def={def}
      row={row}
      title={`${row.salutation ? `${row.salutation} ` : ""}${row.full_name}`}
      basePath={`/prospectos/${id}`}
      activeTab={typeof sp.tab === "string" ? sp.tab : undefined}
      badges={converted ? <span className="badge badge-success"><Tr>Convertido</Tr></span> : null}
      primary={canQuote
        ? <Link href={`/prospectos/${id}/cotizar`} className="btn btn-primary"><FileText size={15} /> <Tr>Cotizar</Tr></Link>
        : canConvert
        ? <Link href={`/prospectos/${id}/convertir`} className="btn btn-primary"><ArrowRightLeft size={15} /> <Tr>Convertir</Tr></Link>
        : !converted && access.canEdit && <Link href={`/prospectos/${id}/editar`} className="btn btn-primary"><Pencil size={15} /> <Tr>Editar</Tr></Link>}
      actions={
        <>
          {typeof row.mobile === "string" && row.mobile && (
            <a href={`https://wa.me/${row.mobile.replace(/\D/g, "")}`} target="_blank" rel="noreferrer" className="btn"><Phone size={15} /> <Tr>WhatsApp</Tr></a>
          )}
          {typeof row.email === "string" && row.email && !converted && <Link href={`/correo/nuevo?prospecto=${id}`} className="btn"><Mail size={15} /> <Tr>Enviar correo</Tr></Link>}
          {canQuote && <Link href={`/prospectos/${id}/cotizar`} className="btn btn-primary solo-escritorio"><FileText size={15} /> <Tr>Cotizar</Tr></Link>}
          {canConvert && (
            <Link href={`/prospectos/${id}/convertir`} className={`btn ${canQuote ? "" : "btn-primary solo-escritorio"}`}><ArrowRightLeft size={15} /> <Tr>Convertir</Tr></Link>
          )}
          {!converted && access.canEdit && <Link href={`/prospectos/${id}/editar`} className={`btn ${canConvert ? "" : "solo-escritorio"}`}><Pencil size={15} /> <Tr>Editar</Tr></Link>}
          {access.canDelete && <DeleteButton object="leads" id={id} label={`el prospecto “${row.full_name}”`} />}
        </>
      }
      headerExtra={
        !converted ? (
          <TerritoryHint channel={(row.industry as string | null) ?? null} market={(row.market as string | null) ?? null} zone={(row.zone as string | null) ?? null}
            department={(row.state as string | null) ?? null} country={(row.country as string | null) ?? null} ownerId={(row.owner_id as string | null) ?? null} prospect />
        ) : converted ? (
          <div className="border-t border-line px-5 py-3">
            <Alert tone="success">
              Convertido el <Fmt date={String(row.converted_at)} /> en{" "}
              {(row.converted_account as Rel) && <Link className="link" href={`/cuentas/${(row.converted_account as Rel)!.id}`}>{(row.converted_account as Rel)!.name}</Link>}
              {(row.converted_contact as Rel) && <> · <Link className="link" href={`/contactos/${(row.converted_contact as Rel)!.id}`}>{(row.converted_contact as Rel)!.full_name}</Link></>}
              {(row.converted_opportunity as Rel) && <> · <Link className="link" href={`/oportunidades/${(row.converted_opportunity as Rel)!.id}`}>{(row.converted_opportunity as Rel)!.name}</Link></>}
            </Alert>
          </div>
        ) : (
          <StatusPath object="leads" id={id} options={LEAD_STATUSES.filter((s) => s !== "Convertido")} current={status}
            canEdit={access.canEdit} negative={["No calificado"]} />
        )
      }
      tabs={[{
        key: "relacionado",
        label: "Relacionado",
        content: (
          <section className="card overflow-hidden">
            <div className="card-header"><h2 className="card-title"><Tr>Campañas</Tr> <span className="badge">{memberships?.length ?? 0}</span></h2></div>
            {(memberships ?? []).length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-muted"><Tr>No participa en campañas.</Tr></p>
            ) : (
              <table className="table">
                <thead><tr><th><Tr>Campaña</Tr></th><th><Tr>Estado de la campaña</Tr></th><th><Tr>Respuesta</Tr></th><th><Tr>Agregado</Tr></th></tr></thead>
                <tbody>
                  {(memberships ?? []).map((m) => (
                    <tr key={m.id}>
                      <td>{m.campaign && <Link className="link" href={`/campanas/${m.campaign.id}`}>{m.campaign.name}</Link>}</td>
                      <td>{m.campaign?.status}</td>
                      <td><span className="badge">{m.status}</span></td>
                      <td><Fmt date={m.created_at} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        ),
      }]}
      activity={{ related: { lead_id: id }, items: activities, users, userId: user.id, canCreate: can(user.access, "activities", "create") && !converted }}
    />
  );
}
