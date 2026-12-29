import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { MinutesEditor } from "@/components/meetings/MinutesEditor";
import { MinutesView, OpenCommitments } from "@/components/meetings/MinutesView";
import { getMinutes, getOpenCommitments } from "@/components/meetings/data";
import { getRecordAccess, getUsers, untypedClient } from "@/lib/records/data";
import { todayISO } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { Tr } from "@/components/ui/Tr";
import { Fmt } from "@/components/ui/Fmt";

export const metadata: Metadata = { title: "Acta de reunión" };

type Meeting = {
  id: string; activity_type: string; subject: string; status: string; start_at: string | null; started_at: string | null; location: string | null;
  owner_id: string | null; account_id: string | null; opportunity_id: string | null;
  owner: { full_name: string } | null; account: { id: string; name: string } | null; opportunity: { id: string; name: string } | null;
};

export default async function MeetingMinutesPage({ params }: PageProps<"/actividades/[id]/acta">) {
  const [user, { id }] = await Promise.all([requireUser(), params]);
  const db = await untypedClient();
  const { data } = await db.from("activities")
    .select("id, activity_type, subject, status, start_at, started_at, location, owner_id, account_id, opportunity_id, owner:profiles!activities_owner_id_fkey(full_name), account:accounts!activities_account_id_fkey(id, name), opportunity:opportunities!activities_opportunity_id_fkey(id, name)")
    .eq("id", id).maybeSingle();
  const meeting = data as unknown as Meeting | null;
  if (!meeting || meeting.activity_type !== "meeting") notFound();
  const [minutes, access] = await Promise.all([getMinutes(id), getRecordAccess("activities", meeting.owner_id)]);
  // Sin iniciar no hay acta: se inicia desde la ficha de la reunión.
  if (!minutes) redirect(`/actividades/${id}`);
  const canWrite = meeting.owner_id === user.id || access.canEdit;
  const editing = !minutes.finished_at && meeting.status === "pending" && canWrite;
  const today = todayISO();

  let editor: React.ReactNode = null;
  if (editing) {
    // Asistentes posibles: contactos de la cuenta, propios o compartidos. Obras: las abiertas de la cuenta, solo si
    // la reunión no es de una oportunidad (hecha desde la cuenta suele hablar de varias).
    const [previous, own, shared, opps, users] = await Promise.all([
      getOpenCommitments(meeting),
      meeting.account_id ? db.from("contacts").select("id, full_name, title").eq("account_id", meeting.account_id).order("full_name").limit(200) : null,
      meeting.account_id ? db.from("contact_accounts").select("contact:contacts(id, full_name, title)").eq("account_id", meeting.account_id) : null,
      meeting.account_id && !meeting.opportunity_id
        ? db.from("opportunities").select("id, name, stage:pipeline_stages!inner(category)").eq("account_id", meeting.account_id).eq("stage.category", "open").order("name").limit(200)
        : null,
      getUsers(),
    ]);
    type C = { id: string; full_name: string; title: string | null };
    const contacts = new Map<string, C>();
    for (const c of (own?.data ?? []) as C[]) contacts.set(c.id, c);
    for (const r of (shared?.data ?? []) as unknown as { contact: C | null }[]) if (r.contact) contacts.set(r.contact.id, r.contact);
    editor = (
      <>
      <OpenCommitments items={previous} canEdit={canWrite} today={today} />
      <MinutesEditor
        activityId={id}
        me={meeting.owner_id ?? user.id}
        today={today}
        contacts={[...contacts.values()].map((c) => ({ id: c.id, name: c.full_name, title: c.title }))}
        opportunities={((opps?.data ?? []) as { id: string; name: string }[]).map((o) => ({ id: o.id, name: o.name }))}
        users={users.filter((u) => u.is_active).map((u) => ({ id: u.id, name: u.full_name }))}
        initial={{
          objective: minutes.objective ?? "", context: minutes.context ?? "", in_person: minutes.in_person,
          attendees: minutes.attendees.map((a) => a.id),
          commitments: minutes.commitments.map((c) => ({
            description: c.description, due_date: c.due_date ?? "", responsible: c.responsible,
            assignee_id: c.assignee && c.assignee.id !== meeting.owner_id ? c.assignee.id : null, opportunity_id: c.opportunity?.id ?? null,
          })),
        }}
      />
      </>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <header className="acta-cabecera">
        <Link href={`/actividades/${id}`} className="acta-volver"><ArrowLeft size={15} /> <Tr>Reunión</Tr></Link>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="acta-asunto">{meeting.subject}</h1>
          {editing ? <span className="badge badge-info" data-testid="acta-en-curso"><Tr>En curso</Tr></span> : minutes.finished_at ? <span className="badge badge-success"><Tr>Acta terminada</Tr></span> : null}
        </div>
        <p className="acta-datos">
          {meeting.account && <Link href={`/cuentas/${meeting.account.id}`} className="link">{meeting.account.name}</Link>}
          {meeting.opportunity && <>{" · "}<Link href={`/oportunidades/${meeting.opportunity.id}`} className="link">{meeting.opportunity.name}</Link></>}
          {(meeting.start_at ?? meeting.started_at) && <>{" · "}<Fmt datetime={meeting.start_at ?? meeting.started_at} /></>}
          {meeting.location && <>{" · "}{meeting.location}</>}
          {meeting.owner && <>{" · "}{meeting.owner.full_name}</>}
        </p>
      </header>
      {editor ?? (minutes.finished_at
        ? <MinutesView minutes={minutes} canEdit={canWrite} today={today} pdfName={`Acta ${meeting.account?.name ?? meeting.subject}.pdf`} />
        : <p className="card p-5 text-sm text-muted"><Tr>Esta reunión está en curso: el acta se podrá leer cuando termine.</Tr></p>)}
    </div>
  );
}
