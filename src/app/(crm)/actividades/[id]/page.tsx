import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CornerLeftUp, NotebookText, Pencil } from "lucide-react";
import { RecordHeader } from "@/components/records/RecordHeader";
import { DetailSections } from "@/components/records/DetailSections";
import { DeleteButton } from "@/components/records/DeleteButton";
import { ActivityStatusButton } from "@/components/activities/StatusButton";
import { StartMeetingButton } from "@/components/meetings/MeetingButtons";
import { getMinutes } from "@/components/meetings/data";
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
  // Reunión: mientras siga pendiente, quien la tiene (o puede editarla) la inicia y lleva su acta; ya terminada, se lee.
  const meeting = String(row.activity_type) === "meeting";
  const minutes = meeting ? await getMinutes(id) : null;
  const started = Boolean(row.started_at);
  const startable = meeting && open;
  const parentId = (row.parent_activity_id as string | null) ?? null;

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <RecordHeader
        def={def}
        row={row}
        title={String(row.subject)}
        badges={<>
          <span className={`badge ${status === "completed" ? "badge-success" : status === "cancelled" ? "" : "badge-warning"}`}>{ACTIVITY_STATUSES[status]}</span>
          {startable && started && <span className="badge badge-info" data-testid="reunion-en-curso"><Tr>En curso</Tr></span>}
        </>}
        primary={startable ? <StartMeetingButton id={id} started={started} /> : open ? <ActivityStatusButton id={id} done={false} /> : access.canEdit && <Link href={`/actividades/${id}/editar`} className="btn btn-primary"><Pencil size={15} /> <Tr>Editar</Tr></Link>}
        actions={
          <>
            {minutes?.finished_at && <Link href={`/actividades/${id}/acta`} className="btn" data-testid="acta-ver"><NotebookText size={15} /> <Tr>Ver el acta</Tr></Link>}
            {startable && <StartMeetingButton id={id} started={started} className="btn btn-primary solo-escritorio" />}
            {closable && <ActivityStatusButton id={id} done={!open} secondary={startable} className={open && !startable ? "solo-escritorio" : ""} />}
            {access.canEdit && <Link href={`/actividades/${id}/editar`} className={`btn ${open ? "" : "btn-primary solo-escritorio"}`}><Pencil size={15} /> <Tr>Editar</Tr></Link>}
            {access.canDelete && <DeleteButton object="activities" id={id} label="esta actividad" />}
          </>
        }
      />
      {parentId && (
        <p className="rounded-lg bg-info-soft px-3 py-2 text-sm font-medium text-info" data-testid="actividad-de-reunion">
          <CornerLeftUp size={14} className="inline" /> <Tr>Salió de una reunión:</Tr>{" "}
          <Link href={`/actividades/${parentId}/acta`} className="link"><Tr>ver el acta</Tr></Link>
        </p>
      )}
      <DetailSections def={def} row={row} />
    </div>
  );
}
