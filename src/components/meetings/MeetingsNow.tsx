import Link from "next/link";
import { Tr } from "@/components/ui/Tr";
import { Fmt } from "@/components/ui/Fmt";
import type { getMeetingsInProgress } from "./data";

/**
 * «Reunidos ahora»: quién está en reunión en este momento y con qué cliente. Cada persona ve las reuniones que ya
 * puede ver (la suya; un líder, las de su equipo). Solo muestra quién y con quién: el acta se lee al terminar.
 */
export function MeetingsNow({ meetings, me }: { meetings: Awaited<ReturnType<typeof getMeetingsInProgress>>; me: string }) {
  if (!meetings.length) return null;
  return (
    <section className="card reunidos" data-testid="reunidos-ahora" aria-label="Reunidos ahora">
      <h2 className="reunidos-titulo"><span className="reunidos-punto" aria-hidden /> <Tr>Reunidos ahora</Tr> <span className="badge">{meetings.length}</span></h2>
      <ul className="reunidos-lista">
        {meetings.map((m) => {
          const mine = m.owner_id === me;
          return (
            <li key={m.id} className="reunido">
              <Link href={mine ? `/actividades/${m.id}/acta` : `/actividades/${m.id}`} className="reunido-quien link">
                {mine ? <Tr>Tú</Tr> : m.owner?.full_name ?? "—"}
              </Link>
              <span className="reunido-donde">
                {m.account?.name ?? m.subject}{m.opportunity ? ` · ${m.opportunity.name}` : ""}
              </span>
              <span className="reunido-hora"><Tr>desde las</Tr> <Fmt time={m.started_at} /></span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
