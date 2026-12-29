import Link from "next/link";
import { Check, Circle, Footprints } from "lucide-react";
import { Tr } from "@/components/ui/Tr";
import { Fmt } from "@/components/ui/Fmt";
import { CustomerCommitmentCheck } from "./MeetingButtons";
import { MinutesPdfButton } from "./MinutesPdfButton";
import type { Commitment, MeetingSummary, Minutes, OpenCommitment } from "./data";

/** Un compromiso con su estado: los del cliente se marcan aquí; los nuestros siguen a su tarea. */
function CommitmentItem({ c, canEdit, today, from }: { c: Commitment; canEdit: boolean; today: string; from?: OpenCommitment["meeting"] }) {
  const late = !c.done && c.due_date !== null && c.due_date < today;
  return (
    <li className={`acta-item ${c.done ? "acta-hecho" : ""}`} data-testid="acta-item">
      {c.responsible === "customer" && canEdit
        ? <CustomerCommitmentCheck id={c.id} done={c.done} label={c.description} />
        : c.done ? <Check size={16} className="acta-marca text-success" aria-label="Cumplido" /> : <Circle size={16} className="acta-marca text-muted" aria-label="Pendiente" />}
      <div className="min-w-0">
        {c.task ? <Link href={`/actividades/${c.task.id}`} className="acta-item-texto link">{c.description}</Link> : <span className="acta-item-texto">{c.description}</span>}
        <p className="acta-item-meta">
          <span className={late ? "text-danger font-semibold" : ""}><Fmt date={c.due_date} />{late && <> · <Tr>vencido</Tr></>}</span>
          {" · "}{c.responsible === "customer" ? <Tr>El cliente</Tr> : c.assignee?.full_name ?? <Tr>Nosotros</Tr>}
          {c.opportunity && <>{" · "}<Link href={`/oportunidades/${c.opportunity.id}`} className="link">{c.opportunity.name}</Link></>}
          {from && <>{" · "}<Link href={`/actividades/${from.id}/acta`} className="link"><Tr>Reunión del</Tr> <Fmt date={from.date} /></Link></>}
        </p>
      </div>
    </li>
  );
}

/** Al empezar una reunión: lo que quedó pendiente de las anteriores con el mismo cliente, para repasarlo primero. */
export function OpenCommitments({ items, canEdit, today }: { items: OpenCommitment[]; canEdit: boolean; today: string }) {
  if (!items.length) return null;
  return (
    <section className="card acta-bloque acta-anteriores" data-testid="acta-anteriores">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="acta-titulo"><Tr>Pendientes de reuniones anteriores</Tr></h2>
        <span className="badge badge-warning">{items.length}</span>
      </div>
      <p className="acta-ayuda"><Tr>Repásalos con el cliente antes de empezar. Los del cliente se marcan aquí; los nuestros se cumplen al completar su tarea.</Tr></p>
      <ul className="acta-lista">
        {items.map((c) => <CommitmentItem key={c.id} c={c} canEdit={canEdit} today={today} from={c.meeting} />)}
      </ul>
    </section>
  );
}

/** «3 de 5 compromisos cumplidos», o nada si el acta no tiene compromisos. */
export function CommitmentCount({ minutes }: { minutes: Minutes }) {
  const total = minutes.commitments.length;
  if (!total) return null;
  const done = minutes.commitments.filter((c) => c.done).length;
  return (
    <span className={`badge ${done === total ? "badge-success" : "badge-warning"}`} data-testid="acta-cumplidos">
      {done} <Tr>de</Tr> {total} <Tr>{total === 1 ? "compromiso cumplido" : "compromisos cumplidos"}</Tr>
    </span>
  );
}

/** Acta terminada, para leer: objetivo, lo hablado, asistentes y compromisos con su estado. */
export function MinutesView({ minutes, canEdit, today, pdfName }: { minutes: Minutes; canEdit: boolean; today: string; pdfName: string }) {
  return (
    <div className="acta" data-testid="acta-vista">
      <div className="acta-acciones"><MinutesPdfButton pdfUrl={`/imprimir/acta/${minutes.activity_id}/pdf`} fileName={pdfName} hasContext={Boolean(minutes.context)} /></div>
      <section className="card acta-bloque">
        <h2 className="acta-titulo"><Tr>Objetivo de la reunión</Tr></h2>
        <p className="acta-parrafo">{minutes.objective}</p>
        {minutes.context && (<><h2 className="acta-titulo mt-4"><Tr>Lo que se habló</Tr></h2><p className="acta-parrafo">{minutes.context}</p></>)}
        {minutes.attendees.length > 0 && (
          <>
            <h2 className="acta-titulo mt-4"><Tr>Quiénes estuvieron</Tr></h2>
            <p className="acta-parrafo">
              {minutes.attendees.map((a, i) => (
                <span key={a.id}>{i > 0 && ", "}<Link href={`/contactos/${a.id}`} className="link">{a.full_name}</Link>{a.title ? ` (${a.title})` : ""}</span>
              ))}
            </p>
          </>
        )}
        {minutes.visit_activity_id && (
          <p className="acta-ayuda mt-4"><Footprints size={14} className="inline" /> <Tr>Fue presencial:</Tr>{" "}
            <Link href={`/actividades/${minutes.visit_activity_id}`} className="link" data-testid="acta-visita"><Tr>ver la visita registrada</Tr></Link>
          </p>
        )}
      </section>
      <section className="card acta-bloque">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="acta-titulo"><Tr>Compromisos</Tr></h2>
          <CommitmentCount minutes={minutes} />
        </div>
        {minutes.commitments.length === 0 ? <p className="acta-ayuda"><Tr>Esta reunión no dejó compromisos.</Tr></p> : (
          <ul className="acta-lista">
            {minutes.commitments.map((c) => <CommitmentItem key={c.id} c={c} canEdit={canEdit} today={today} />)}
          </ul>
        )}
      </section>
    </div>
  );
}

/** Pestaña «Reuniones» de la cuenta o de la oportunidad: cada reunión con lo esencial de su acta. */
export function MeetingsTimeline({ meetings, showOpportunity }: { meetings: MeetingSummary[]; showOpportunity: boolean }) {
  if (!meetings.length) {
    return <p className="card p-5 text-sm text-muted"><Tr>Aún no hay reuniones con este cliente. Programa una desde «Nueva actividad» y, al llegar la hora, toca «Iniciar reunión» para llevar el acta.</Tr></p>;
  }
  return (
    <ol className="reuniones" data-testid="reuniones">
      {meetings.map((m) => (
        <li key={m.id} className="card reunion">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <Link href={m.minutes ? `/actividades/${m.id}/acta` : `/actividades/${m.id}`} className="reunion-asunto link">{m.subject}</Link>
            <span className="reunion-fecha"><Fmt date={m.date} />{m.owner ? ` · ${m.owner.full_name}` : ""}</span>
          </div>
          {showOpportunity && m.opportunity && <p className="acta-item-meta"><Link href={`/oportunidades/${m.opportunity.id}`} className="link">{m.opportunity.name}</Link></p>}
          {m.minutes?.finished_at ? (
            <>
              <p className="reunion-objetivo">{m.minutes.objective}</p>
              <div className="flex flex-wrap items-center gap-2">
                <CommitmentCount minutes={m.minutes} />
                {m.minutes.attendees.length > 0 && <span className="acta-item-meta">{m.minutes.attendees.map((a) => a.full_name).join(", ")}</span>}
              </div>
            </>
          ) : m.status === "pending" && m.started_at ? (
            <span className="badge badge-info"><Tr>En curso</Tr></span>
          ) : (
            <p className="acta-item-meta"><Tr>{m.status === "completed" ? "Sin acta" : "Programada"}</Tr></p>
          )}
        </li>
      ))}
    </ol>
  );
}
