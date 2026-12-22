"use client";

import { useEffect, useId, useRef, useState } from "react";
import { openQuoteParts, type QuotePart } from "@/lib/records/actions";
import { formatCurrency } from "@/lib/format";
import { Tr } from "@/components/ui/Tr";
import { useValueLabel } from "@/lib/i18n/client";

/** Lo que decidió la persona: sin cotizaciones abiertas (`quoteIds` vacío) o cuáles se ganaron y si son todas. */
export type WinChoice = { quoteIds: string[]; all: boolean };

/**
 * «Marcar ganada»: si la oportunidad tiene cotizaciones abiertas, pregunta cuáles se ganaron (con «Seleccionar
 * todas»); sin ellas, solo confirma. Las que esperan aprobación se ven, pero no se pueden elegir.
 */
export function WinDialog({ opportunityId, onCancel, onConfirm }: {
  opportunityId: string | null; onCancel: () => void; onConfirm: (choice: WinChoice) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (opportunityId && !d.open) d.showModal();
    if (!opportunityId && d.open) d.close();
  }, [opportunityId]);

  return (
    <dialog ref={ref} aria-labelledby={titleId} onCancel={(e) => { e.preventDefault(); onCancel(); }}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-0 text-ink shadow-[var(--shadow-lg)]">
      {opportunityId && <WinForm key={opportunityId} opportunityId={opportunityId} titleId={titleId} onCancel={onCancel} onConfirm={onConfirm} />}
    </dialog>
  );
}

function WinForm({ opportunityId, titleId, onCancel, onConfirm }: {
  opportunityId: string; titleId: string; onCancel: () => void; onConfirm: (choice: WinChoice) => void;
}) {
  const valueLabel = useValueLabel();
  const [parts, setParts] = useState<QuotePart[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  // El contenido se monta con cada oportunidad (ver `key` abajo): el estado empieza limpio y aquí solo se carga.
  useEffect(() => {
    let alive = true;
    openQuoteParts(opportunityId).then((res) => {
      if (!alive) return;
      setParts(res.parts);
      setError(res.message ?? null);
    }, () => { if (alive) { setParts([]); setError("No se pudieron cargar las cotizaciones. Revisa la conexión e inténtalo de nuevo."); } });
    return () => { alive = false; };
  }, [opportunityId]);

  const pickable = (parts ?? []).filter((p) => p.status !== "En revisión");
  const allPicked = pickable.length > 0 && pickable.every((p) => picked.has(p.id));
  const total = (parts ?? []).filter((p) => picked.has(p.id)).reduce((s, p) => s + p.net_total, 0);
  const currency = parts?.[0]?.currency ?? "COP";
  const hasParts = (parts?.length ?? 0) > 0;
  const toggle = (id: string) => setPicked((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return (
        <form method="dialog" className="space-y-4 p-5"
          onSubmit={(e) => { e.preventDefault(); onConfirm({ quoteIds: [...picked], all: hasParts && picked.size === parts!.length }); }}>
          <h2 id={titleId} className="text-lg font-medium">
            <Tr>{hasParts ? "¿Qué cotizaciones se ganaron?" : "¿Marcar la oportunidad como ganada?"}</Tr>
          </h2>
          {parts === null && <p className="text-sm text-muted" role="status"><Tr>Buscando sus cotizaciones…</Tr></p>}
          {error && <p className="error-text">{error}</p>}
          {parts !== null && !hasParts && !error && (
            <p className="text-sm text-muted"><Tr>Pasa a la etapa ganada y cuenta como venta en Indicadores, Metas y Pronóstico.</Tr></p>
          )}
          {hasParts && (
            <>
              <p className="text-sm text-muted">
                <Tr>Las que elijas quedan Aceptadas. Si eliges todas, la oportunidad queda ganada. Si eliges solo algunas, lo ganado pasa a su propia oportunidad ganada y esta sigue abierta con lo que falta.</Tr>
              </p>
              <label className="flex min-h-11 items-center gap-3 border-b border-line px-1 pb-2 text-sm font-semibold">
                <input type="checkbox" className="size-4 accent-[var(--brand)]" checked={allPicked} disabled={pickable.length === 0}
                  onChange={(e) => setPicked(e.target.checked ? new Set(pickable.map((p) => p.id)) : new Set())} />
                <Tr>Seleccionar todas</Tr>
              </label>
              <ul className="max-h-[45dvh] space-y-1 overflow-y-auto">
                {parts!.map((p) => {
                  const waiting = p.status === "En revisión";
                  return (
                    <li key={p.id}>
                      <label className={`flex min-h-11 items-center gap-3 rounded-lg px-1 py-1.5 text-sm ${waiting ? "text-muted" : "hover:bg-surface-3"}`}>
                        <input type="checkbox" className="size-4 flex-none accent-[var(--brand)]" checked={picked.has(p.id)} disabled={waiting} onChange={() => toggle(p.id)} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{p.name}</span>
                          <span className="block truncate text-xs text-muted">
                            {p.quote_number} · {valueLabel(p.status)}{waiting && <> · <Tr>espera aprobación, no se puede marcar ganada</Tr></>}
                          </span>
                        </span>
                        <span className="num flex-none font-semibold">{formatCurrency(p.net_total, p.currency)}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
              <p className="flex items-center justify-between border-t border-line px-1 pt-3 text-sm" aria-live="polite">
                <span className="text-muted"><Tr>Ganado</Tr> ({picked.size}/{parts!.length})</span>
                <span className="num font-semibold">{formatCurrency(total, currency)}</span>
              </p>
            </>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn" onClick={onCancel}><Tr>Volver</Tr></button>
            <button type="submit" className="btn btn-primary" disabled={parts === null || !!error || (hasParts && picked.size === 0)}><Tr>Marcar ganada</Tr></button>
          </div>
        </form>
  );
}
