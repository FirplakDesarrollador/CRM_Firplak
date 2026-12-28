"use client";

import { useTransition } from "react";
import { Check, RotateCcw } from "lucide-react";
import { setActivityStatus } from "@/lib/records/actions";
import { useT } from "@/lib/i18n/client";

/** Completar (o reabrir) una actividad de un toque, sin pasar por el formulario de edición. */
export function ActivityStatusButton({ id, done, className = "", secondary = false }: { id: string; done: boolean; className?: string; /** Sin el color principal: hay otra acción principal al lado. */ secondary?: boolean }) {
  const t = useT();
  const [pending, start] = useTransition();
  return (
    <button type="button" disabled={pending} data-testid="actividad-estado"
      className={`btn ${done || secondary ? "" : "btn-primary"} ${className}`}
      onClick={() => start(async () => { await setActivityStatus(id, done ? "pending" : "completed"); })}>
      {done ? <RotateCcw size={15} /> : <Check size={16} />} {t(pending ? "Guardando…" : done ? "Reabrir" : "Marcar completada")}
    </button>
  );
}
