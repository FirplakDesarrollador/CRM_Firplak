"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Check, ChevronRight } from "lucide-react";
import { useT } from "@/lib/i18n/client";

export type Phase = {
  key: string;
  label: string;
  /** Paso ya superado: lleva la marca y llena su segmento. */
  done?: boolean;
  /** Estado terminal negativo (rechazada, cancelado…): en rojo cuando es el actual. */
  danger?: boolean;
  /** Dato corto a la derecha (p. ej. la probabilidad de la etapa). */
  hint?: string;
};

/**
 * El camino de estados o etapas en el celular. La ruta horizontal de computador no cabe (seis pasos piden unos 670 px
 * en una pantalla de 390) y un toque al deslizarla cambiaba el estado sin querer. Aquí es una sola fila con el estado
 * actual y su avance; al tocarla sube una hoja con todos los pasos, en filas de 52 px, y elegir uno lo cambia.
 * Solo se muestra bajo el corte que indique `className` (`md:hidden` o `sm:hidden`); estilos en `.fase-*` de globals.css.
 */
export function PhaseSheet({ title, phases, current, currentLabel, tone, readOnly, busy, onPick, className = "" }: {
  /** «Estado» o «Etapa». */
  title: string;
  phases: Phase[];
  current: string;
  /** Texto del estado actual cuando no está entre los pasos (oportunidad ganada o perdida). */
  currentLabel?: string;
  tone?: "danger" | "success";
  readOnly?: boolean;
  busy?: boolean;
  onPick: (key: string) => void;
  className?: string;
}) {
  const t = useT();
  const pathname = usePathname();
  const sheet = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // Navegador sin `popover`: los pasos se despliegan debajo de la fila, dentro de la página.
  const [inline, setInline] = useState(false);
  const index = phases.findIndex((p) => p.key === current);
  const now = index >= 0 ? phases[index] : null;
  const danger = tone === "danger" || Boolean(now?.danger);

  useEffect(() => {
    const el = sheet.current;
    if (!el) return;
    const onToggle = (e: Event) => setOpen((e as ToggleEvent).newState === "open");
    el.addEventListener("toggle", onToggle);
    return () => el.removeEventListener("toggle", onToggle);
  }, []);
  // Al cambiar de pantalla la hoja no debe quedar abierta.
  useEffect(() => () => {
    const el = sheet.current;
    if (el?.matches?.(":popover-open")) el.hidePopover();
  }, [pathname]);

  const close = () => {
    if (sheet.current?.matches?.(":popover-open")) sheet.current.hidePopover();
    setInline(false);
  };

  return (
    <div className={`fase-movil ${className}`} data-testid="fase-movil">
      <button type="button" className="fase-fila" aria-haspopup="dialog" aria-expanded={open || inline}
        onClick={() => (sheet.current?.showPopover ? sheet.current.showPopover() : setInline((v) => !v))}>
        <span className="fase-cab">
          <span className="fase-rotulo">{t(title)}</span>
          <span className={`fase-valor ${danger ? "fase-mal" : tone === "success" ? "fase-bien" : ""}`}>{now?.label ?? currentLabel ?? "—"}</span>
          {index >= 0 && <span className="fase-cuenta num">{index + 1}/{phases.length}</span>}
          <ChevronRight size={18} aria-hidden="true" className="fase-flecha" />
        </span>
        <span className="fase-barra" aria-hidden="true">
          {phases.map((p, i) => (
            <span key={p.key} className={p.key === current ? (danger ? "fase-seg-mal" : "fase-seg-actual") : p.done || (index >= 0 && i < index && !danger) ? "fase-seg-hecho" : ""} />
          ))}
        </span>
      </button>
      {/* `popover` la saca a la capa superior (la tarjeta la recortaría) y la cierra al tocar fuera o con Esc. */}
      <div ref={sheet} popover="auto" className={`fase-hoja ${inline ? "fase-en-linea" : ""}`}
        role={open ? "dialog" : undefined} aria-label={open ? t(title) : undefined}>
        <p className="fase-titulo">{t(title)}</p>
        <ul className="fase-lista">
          {phases.map((p) => {
            const isCurrent = p.key === current;
            return (
              <li key={p.key}>
                <button type="button" className={`fase-opcion ${p.danger ? "fase-peligro" : ""} ${isCurrent ? "fase-opcion-actual" : ""}`}
                  aria-current={isCurrent ? "true" : undefined} disabled={readOnly || busy || isCurrent}
                  onClick={() => { close(); onPick(p.key); }}>
                  <span className="fase-marca" aria-hidden="true">{p.done && !isCurrent ? <Check size={16} /> : null}</span>
                  <span className="fase-nombre">{p.label}</span>
                  {p.hint && <span className="fase-pista num">{p.hint}</span>}
                  {isCurrent && <span className="fase-actual">{t("Actual")}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
