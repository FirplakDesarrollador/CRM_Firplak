"use client";

import { useTransition } from "react";
import Link from "next/link";
import { NotebookPen, Play } from "lucide-react";
import { ActionForm } from "@/components/ui/ActionForm";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { useT } from "@/lib/i18n/client";
import { setCommitmentDone, startMeeting } from "@/lib/records/meeting-actions";

/** «Iniciar reunión» (la pone en curso y abre el acta) o, si ya se inició, «Seguir con el acta». */
export function StartMeetingButton({ id, started, className = "btn btn-primary" }: { id: string; started: boolean; className?: string }) {
  const t = useT();
  if (started) {
    return <Link href={`/actividades/${id}/acta`} className={className} data-testid="acta-seguir"><NotebookPen size={15} /> {t("Seguir con el acta")}</Link>;
  }
  return (
    <ActionForm action={startMeeting.bind(null, id)} className="contents">
      <SubmitButton className={className} pendingText="Iniciando…" data-testid="reunion-iniciar"><Play size={15} /> {t("Iniciar reunión")}</SubmitButton>
    </ActionForm>
  );
}

/** El cliente cumplió su compromiso: lo marca quien lleva la reunión. */
export function CustomerCommitmentCheck({ id, done, label }: { id: string; done: boolean; label: string }) {
  const [pending, start] = useTransition();
  return (
    <input type="checkbox" className="acta-check" checked={done} disabled={pending} aria-label={label}
      onChange={(e) => { const next = e.target.checked; start(async () => { await setCommitmentDone(id, next); }); }} />
  );
}
