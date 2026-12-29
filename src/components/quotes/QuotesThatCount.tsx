"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { ListChecks } from "lucide-react";
import { markQuotesThatCount, setQuotePartRole, type PartRole } from "@/lib/quotes/counting-actions";
import { formatCurrency } from "@/lib/format";
import { useT, useValueLabel } from "@/lib/i18n/client";
import { Fmt } from "@/components/ui/Fmt";

export type CountingPart = {
  id: string; quote_number: string | null; name: string; status: string; net_total: number; currency: string;
  /** Lo que marcó el asesor (null = sin responder) y si hoy suma. */
  choice: boolean | null; counts: boolean;
};

/**
 * Pestaña «Cotizaciones» de la oportunidad, con dos o más cotizaciones abiertas: casillas para decir cuáles cuentan en
 * el valor y el pronóstico. Sin marcar, cuenta solo la de menor valor (y el dueño tiene una tarea pendiente).
 */
export function QuotesThatCount({ opportunityId, parts, canEdit, lastChange }: {
  opportunityId: string; parts: CountingPart[]; canEdit: boolean;
  /** Última vez que alguien marcó cuáles cuentan (queda en el historial de cambios de la oportunidad). */
  lastChange?: { by: string | null; at: string } | null;
}) {
  const t = useT();
  const valueLabel = useValueLabel();
  const saved = parts.filter((p) => p.counts).map((p) => p.id);
  const [picked, setPicked] = useState<Set<string>>(new Set(saved));
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();
  const undecided = parts.some((p) => p.choice === null);
  const noneMarked = !parts.some((p) => p.choice);
  const changed = picked.size !== saved.length || saved.some((id) => !picked.has(id));
  const currency = parts[0]?.currency ?? "COP";
  const total = parts.filter((p) => picked.has(p.id)).reduce((s, p) => s + p.net_total, 0);

  const toggle = (id: string) => {
    setDone(false);
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const save = () => start(async () => {
    setError(null);
    const res = await markQuotesThatCount(opportunityId, [...picked]);
    if (res.ok) setDone(true); else setError(res.message ?? t("No se pudo guardar."));
  });

  return (
    <section className="card overflow-hidden" data-testid="cotizaciones-cuentan">
      <div className="card-header">
        <h2 className="card-title"><ListChecks size={16} /> {t("¿Cuáles cotizaciones cuentan?")}</h2>
      </div>
      <div className="space-y-3 p-4">
        <p className="text-sm text-muted">
          {t("Marca las que ves con posibilidad real de cierre: solo esas suman en el valor de la oportunidad y en el pronóstico. Las demás siguen abiertas como alternativas.")}
        </p>
        {undecided && (
          <p className="rounded-lg bg-[var(--warning-soft)] px-3 py-2 text-sm font-medium text-[var(--warning)]" data-testid="cotizaciones-cuentan-aviso">
            {noneMarked
              ? t("Todavía no las has marcado: por ahora solo cuenta la de menor valor.")
              : t("Hay cotizaciones nuevas sin responder: por ahora solo cuentan las que ya estaban marcadas.")}
          </p>
        )}
        <ul className="divide-y divide-line">
          {parts.map((p) => (
            <li key={p.id}>
              <label className="flex min-h-12 cursor-pointer items-center gap-3 px-1 py-2 text-sm">
                <input type="checkbox" className="size-5 flex-none accent-[var(--brand)]" checked={picked.has(p.id)} disabled={!canEdit || pending}
                  onChange={() => toggle(p.id)} data-testid="cotizacion-cuenta" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{p.name}</span>
                  <span className="block truncate text-xs text-muted">{p.quote_number} · {valueLabel(p.status)}</span>
                </span>
                <span className="num flex-none font-semibold">{formatCurrency(p.net_total, p.currency)}</span>
              </label>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
          <p className="text-sm" aria-live="polite" data-testid="cotizaciones-cuentan-total">
            <span className="text-muted">{t("Valor de la oportunidad")} ({picked.size}/{parts.length}): </span>
            <span className="num font-semibold">{formatCurrency(total, currency)}</span>
          </p>
          {canEdit && (
            <button type="button" className="btn btn-primary max-md:w-full" disabled={pending || picked.size === 0 || (!changed && !undecided)}
              onClick={save} data-testid="cotizaciones-cuentan-guardar">
              {pending ? t("Guardando…") : t("Guardar")}
            </button>
          )}
        </div>
        {picked.size === 0 && <p className="text-sm text-muted">{t("Marca al menos una cotización.")}</p>}
        {lastChange && (
          <p className="text-xs text-muted" data-testid="cotizaciones-cuentan-ultimo">
            {t("Último cambio de marcas:")} {lastChange.by ?? t("Sistema")} · <Fmt datetime={lastChange.at} />.{" "}
            <Link href={`/oportunidades/${opportunityId}?tab=cambios`} className="font-medium underline">{t("Ver historial")}</Link>
          </p>
        )}
        {error && <p className="error-text" role="alert">{error}</p>}
        {done && !changed && <p className="text-sm font-medium text-[var(--success)]" role="status">{t("Guardado. El valor y el pronóstico ya usan estas cotizaciones.")}</p>}
      </div>
    </section>
  );
}

const ROLES: { role: PartRole; label: string; help: string }[] = [
  { role: "adds", label: "Se suma", help: "Es otra parte del mismo negocio: cuenta junto con las demás." },
  { role: "replaces", label: "Reemplaza a las anteriores", help: "Solo cuenta esta. Las otras siguen abiertas, sin sumar." },
  { role: "alternative", label: "Es una alternativa", help: "Es otra opción para que el cliente compare: no suma." },
];

/**
 * En la cotización: su oportunidad ya tiene otras cotizaciones abiertas y de esta aún no se ha dicho qué es.
 * Responder aquí evita que el pronóstico sume dos opciones del mismo negocio.
 */
export function QuoteRolePrompt({ quoteId, opportunityId, others }: { quoteId: string; opportunityId: string; others: number }) {
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const answer = (role: PartRole) => start(async () => {
    setError(null);
    const res = await setQuotePartRole(quoteId, role);
    if (!res.ok) setError(res.message ?? t("No se pudo guardar."));
  });
  return (
    <section className="card p-4" data-testid="cotizacion-papel" aria-labelledby="cotizacion-papel-titulo">
      <h2 id="cotizacion-papel-titulo" className="text-base font-semibold">{t("¿Qué es esta cotización frente a las otras de la oportunidad?")}</h2>
      <p className="mt-1 text-sm text-muted">
        {(others === 1 ? t("La oportunidad ya tiene otra cotización abierta.") : t("La oportunidad ya tiene otras {n} cotizaciones abiertas.").replace("{n}", String(others)))}{" "}
        {t("Tu respuesta define cuánto vale la oportunidad en el pronóstico. La puedes cambiar después en la")}{" "}
        <Link href={`/oportunidades/${opportunityId}?tab=cotizaciones`} className="font-medium underline">{t("pestaña Cotizaciones de la oportunidad")}</Link>.
      </p>
      <div className="mt-3 grid gap-2 md:grid-cols-3">
        {ROLES.map((r) => (
          <button key={r.role} type="button" disabled={pending} onClick={() => answer(r.role)} data-testid={`cotizacion-papel-${r.role}`}
            className="min-h-12 rounded-lg border border-line bg-surface px-3 py-2.5 text-left hover:bg-surface-3 disabled:opacity-60">
            <span className="block text-sm font-semibold">{t(r.label)}</span>
            <span className="block text-xs text-muted">{t(r.help)}</span>
          </button>
        ))}
      </div>
      {error && <p className="error-text mt-2" role="alert">{error}</p>}
    </section>
  );
}
