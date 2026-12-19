import { Tr } from "@/components/ui/Tr";
import { formatNumber, formatPercent } from "@/lib/format";
import type { VisitSummary } from "@/lib/goals/visits";

/**
 * Visitas del periodo contra su meta: arriba el total, abajo una barra por línea de enfoque con la raya de su meta.
 * Todas las barras comparten escala (la cifra más alta entre visitas y metas), así se comparan entre sí.
 * Una visita con dos enfoques cuenta en las dos líneas y una sola vez en el total.
 */
export function VisitFocus({ summary, scope }: { summary: VisitSummary; scope?: string }) {
  const { total, lines, none } = summary;
  const scale = Math.max(1, none, ...lines.flatMap((l) => [l.visits, l.target ?? 0]));
  const pct = (v: number) => `${Math.min(100, (v / scale) * 100)}%`;
  const share = total.target ? (total.visits / total.target) * 100 : null;
  return (
    <section className="card" data-testid="visitas-enfoque">
      <div className="card-header">
        <h2 className="card-title"><Tr>Visitas por enfoque</Tr></h2>
        {scope && <span className="text-xs text-muted">{scope}</span>}
      </div>
      <div className="grid gap-x-8 gap-y-4 p-4 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
        <div>
          <p className="kpi-value" data-testid="visitas-total">
            {formatNumber(total.visits)}
            <span className="kpi-unit">{total.target !== null ? <><Tr>de</Tr> {formatNumber(total.target)} <Tr>visitas</Tr></> : <Tr>visitas</Tr>}</span>
          </p>
          {total.target !== null && total.target > 0 && (
            <>
              <div className="visita-riel mt-3" role="img" aria-label={`${formatNumber(total.visits)} / ${formatNumber(total.target)}`}>
                <i style={{ width: `${Math.min(100, share ?? 0)}%` }} />
              </div>
              <p className="mt-2 text-sm font-medium text-brand">{formatPercent(share ?? 0)} <Tr>de la meta</Tr></p>
            </>
          )}
          {total.target === null && <p className="mt-2 text-xs text-muted"><Tr>Sin meta de visitas para este periodo. Se define en Metas.</Tr></p>}
        </div>
        <div>
          <ul className="space-y-1.5">
            {lines.map((l) => {
              const low = l.target !== null && l.target > 0 && l.visits < l.target / 2;
              return (
                <li key={l.line} className="visita-linea" data-testid="visitas-linea">
                  <span className="min-w-0 [overflow-wrap:anywhere]">{l.line}</span>
                  <span className="visita-barra" aria-hidden>
                    <i className={low ? "bajo" : undefined} style={{ width: pct(l.visits) }} />
                    {l.target !== null && l.target > 0 && <u style={{ left: pct(l.target) }} />}
                  </span>
                  <span className="num text-right font-semibold">
                    {formatNumber(l.visits)}{l.target !== null && <span className="font-normal text-muted"> / {formatNumber(l.target)}</span>}
                  </span>
                </li>
              );
            })}
            {none > 0 && (
              <li className="visita-linea text-muted" data-testid="visitas-sin-enfoque">
                <span><Tr>Sin enfoque</Tr></span>
                <span className="visita-barra" aria-hidden><i className="gris" style={{ width: pct(none) }} /></span>
                <span className="num text-right font-semibold">{formatNumber(none)}</span>
              </li>
            )}
          </ul>
          <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-3 text-xs text-muted">
            <span className="visita-clave"><i /> <Tr>Visitas hechas</Tr></span>
            <span className="visita-clave"><i className="bajo" /> <Tr>Menos de la mitad de la meta</Tr></span>
            <span className="visita-clave"><u /> <Tr>Meta</Tr></span>
          </p>
        </div>
      </div>
    </section>
  );
}
