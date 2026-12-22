"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useT } from "@/lib/i18n/client";

/**
 * Tope de filas de una lista relacionada: muestra las primeras y un «Ver más» que va abriendo el resto por tandas.
 * Las filas llegan ya dibujadas desde el servidor; aquí solo se decide cuántas se ven (`data-tope` + CSS).
 */
export function RelatedLimit({ total, first = 5, step = 15, children }: { total: number; first?: number; step?: number; children: React.ReactNode }) {
  const t = useT();
  const [shown, setShown] = useState(first);
  if (total <= first) return <>{children}</>;
  const next = Math.min(total, shown + step);
  return (
    <div>
      <style>{`.lista-tope[data-tope="${shown}"] :is(ul > li, tbody > tr):nth-child(n+${shown + 1}) { display: none; }`}</style>
      <div data-tope={shown} className="lista-tope" data-testid="relacionados-tope">{children}</div>
      <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2 text-sm">
        <span className="text-muted">{Math.min(shown, total)} {t("de")} {total}</span>
        <span className="flex gap-2">
          {shown > first && (
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShown(first)}>
              <ChevronUp size={14} aria-hidden /> {t("Ver menos")}
            </button>
          )}
          {shown < total && (
            <button type="button" className="btn btn-sm" onClick={() => setShown(next)}>
              <ChevronDown size={14} aria-hidden /> {t("Ver más")}
            </button>
          )}
        </span>
      </div>
    </div>
  );
}
