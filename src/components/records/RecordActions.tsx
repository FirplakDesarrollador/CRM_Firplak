"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { MoreHorizontal } from "lucide-react";
import { useT } from "@/lib/i18n/client";

/**
 * Acciones de la cabecera de una ficha. En computador son los botones de siempre, en fila. En el celular queda una
 * sola acción destacada (`primary`) y «Más», que abre las demás en una hoja desde abajo (`.acciones` en globals.css).
 * Si `primary` repite un botón de `children`, ese lleva la clase `solo-escritorio` para no salir dos veces.
 */
export function RecordActions({ primary, children }: { primary?: React.ReactNode; children: React.ReactNode }) {
  const t = useT();
  const pathname = usePathname();
  const sheet = useRef<HTMLDivElement>(null);
  // Abierta es un diálogo; cerrada (y en computador, donde es la fila de botones) no anuncia ningún papel.
  const [open, setOpen] = useState(false);
  // Navegador sin `popover`: las acciones se despliegan debajo, dentro de la página.
  const [inline, setInline] = useState(false);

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

  return (
    <div className="acciones">
      {primary && <div className="acciones-principal">{primary}</div>}
      <button type="button" className="btn acciones-mas" aria-haspopup="dialog" aria-expanded={open || inline}
        onClick={() => (sheet.current?.showPopover ? sheet.current.showPopover() : setInline((v) => !v))}>
        {t("Más")} <MoreHorizontal size={16} aria-hidden="true" />
      </button>
      {/* `popover` la saca a la capa superior (la tarjeta de vidrio la recortaría) y la cierra al tocar fuera o con Esc. */}
      <div ref={sheet} popover="auto" className={`acciones-resto ${inline ? "acciones-en-linea" : ""}`}
        role={open ? "dialog" : undefined} aria-label={open ? t("Más acciones") : undefined}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("a") && sheet.current?.matches(":popover-open")) sheet.current.hidePopover();
        }}>
        <div className="acciones-lista">{children}</div>
      </div>
    </div>
  );
}
