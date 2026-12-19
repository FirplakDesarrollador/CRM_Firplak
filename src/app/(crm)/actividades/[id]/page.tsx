import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
import { RecordHeader } from "@/components/records/RecordHeader";
import { DetailSections } from "@/components/records/DetailSections";
import { DeleteButton } from "@/components/records/DeleteButton";
import { ActivityStatusButton } from "@/components/activities/StatusButton";
import { getObjectDef, getRecord, getRecordAccess } from "@/lib/records/data";
import { ACTIVITY_STATUSES } from "@/lib/objects/picklists";
import { requireUser } from "@/lib/session";

import { Tr } from "@/components/ui/Tr";
export const metadata: Metadata = { title: "Actividad" };

export default async function ActivityDetailPage({ params }: PageProps<"/actividades/[id]">) {
  const [, { id }] = await Promise.all([requireUser(), params]);
  const def = await getObjectDef("activities");
  const row = await getRecord(def, id);
  if (!row) notFound();
  const access = await getRecordAccess("activities", row.owner_id as string | null);
  const status = String(row.status);
  // Tareas, llamadas y reuniones se completan o reabren aquí mismo; en el celular es la acción principal mientras
  // sigan abiertas, y «Editar» pasa a «Más».
  const closable = access.canEdit && ["task", "call", "meeting"].includes(String(row.activity_type)) && status !== "cancelled";
  const open = closable && status !== "completed";

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <RecordHeader
        def={def}
        row={row}
        title={String(row.subject)}
        badges={<span className={`badge ${status === "completed" ? "badge-success" : status === "cancelled" ? "" : "badge-warning"}`}>{ACTIVITY_STATUSES[status]}</span>}
        primary={open ? <ActivityStatusButton id={id} done={false} /> : access.canEdit && <Link href={`/actividades/${id}/editar`} className="btn btn-primary"><Pencil size={15} /> <Tr>Editar</Tr></Link>}
        actions={
          <>
            {closable && <ActivityStatusButton id={id} done={!open} className={open ? "solo-escritorio" : ""} />}
            {access.canEdit && <Link href={`/actividades/${id}/editar`} className={`btn ${open ? "" : "btn-primary solo-escritorio"}`}><Pencil size={15} /> <Tr>Editar</Tr></Link>}
            {access.canDelete && <DeleteButton object="activities" id={id} label="esta actividad" />}
          </>
        }
      />
      <DetailSections def={def} row={row} />
    </div>
  );
}
