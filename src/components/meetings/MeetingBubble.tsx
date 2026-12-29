"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { NotebookPen, Play, X } from "lucide-react";
import { ActionForm } from "@/components/ui/ActionForm";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { useT } from "@/lib/i18n/client";
import { startMeeting } from "@/lib/records/meeting-actions";

export type BubbleMeeting = { id: string; subject: string; start_at: string | null; started_at: string | null; account: string | null };

const HIDDEN_KEY = "crm_reunion_oculta";
const noop = () => () => undefined;

/**
 * Aviso en todas las pantallas del CRM, arriba del contenido (pedido de Luis, 28 dic 2026). Va en el flujo de la
 * página y no flotando encima: flotando abajo tapaba «Guardar», el panel de actividad y las barras del celular.
 * Cuando llega la hora de una reunión de hoy aparece
 * «Iniciar reunión», y mientras esté en curso, «Seguir con el acta». Las reuniones de hoy llegan con la página y el
 * reloj se revisa aquí cada 30 s, así que sale a la hora aunque nadie recargue. La × lo oculta para esa reunión.
 * Una reunión iniciada hace más de 12 horas y aún abierta se avisa como «Reunión sin terminar» hasta que se
 * termine el acta o se cancele la reunión.
 */
const STALE_MS = 12 * 3600_000;
export function MeetingBubble({ meetings }: { meetings: BubbleMeeting[] }) {
  const t = useT();
  const pathname = usePathname();
  const mounted = useSyncExternalStore(noop, () => true, () => false);
  const [now, setNow] = useState(() => Date.now());
  const [hidden, setHidden] = useState<string | null>(null);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  if (!mounted) return null;
  const dismissed = (hidden ?? sessionStorage.getItem(HIDDEN_KEY) ?? "").split(",");
  const isStale = (m: BubbleMeeting) => Boolean(m.started_at) && now - Date.parse(m.started_at!) > STALE_MS;
  // Primero la que está en curso; si no, la última cuya hora ya llegó; si no, la que quedó sin terminar.
  const running = meetings.filter((m) => m.started_at && !isStale(m));
  const due = meetings.filter((m) => !m.started_at && m.start_at && Date.parse(m.start_at) <= now).reverse();
  const meeting = [...running, ...due, ...meetings.filter(isStale)]
    .find((m) => !dismissed.includes(m.id) && !pathname.startsWith(`/actividades/${m.id}`));
  if (!meeting) return null;
  const stale = isStale(meeting);
  const title = stale ? "Reunión sin terminar" : meeting.started_at ? "Reunión en curso" : "Es hora de tu reunión";
  const hide = () => { const next = [...dismissed.filter(Boolean), meeting.id].join(","); sessionStorage.setItem(HIDDEN_KEY, next); setHidden(next); };
  return (
    <aside className="reunion-flotante" data-testid="reunion-flotante" data-estado={stale ? "sin-terminar" : meeting.started_at ? "en-curso" : "por-iniciar"} aria-label={t(title)}>
      <Link href={`/actividades/${meeting.id}`} className="reunion-flotante-texto">
        <span className="reunion-flotante-cuando">{t(title)}</span>
        <span className="reunion-flotante-asunto">{meeting.account ?? meeting.subject}</span>
      </Link>
      {meeting.started_at ? (
        <Link href={`/actividades/${meeting.id}/acta`} className="btn btn-primary" data-testid="flotante-seguir"><NotebookPen size={15} /> {t(stale ? "Terminar el acta" : "Seguir con el acta")}</Link>
      ) : (
        <ActionForm action={startMeeting.bind(null, meeting.id)} className="contents">
          <SubmitButton pendingText="Iniciando…" data-testid="flotante-iniciar"><Play size={15} /> {t("Iniciar reunión")}</SubmitButton>
        </ActionForm>
      )}
      <button type="button" className="reunion-flotante-cerrar" aria-label={t("Ocultar")} onClick={hide}><X size={16} /></button>
    </aside>
  );
}
