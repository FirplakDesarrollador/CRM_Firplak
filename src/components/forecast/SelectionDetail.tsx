import { Tr } from "@/components/ui/Tr";
import { formatCompactCurrency, formatCurrency } from "@/lib/format";
import type { BreakdownCustomer } from "@/lib/goals/actions";
import { REAL_LAYERS, layerBackground } from "./real-layers";

const total = (r: BreakdownCustomer) => r.invoiced + r.backlog + r.opportunities + r.projected;
const pct = (part: number, whole: number) => {
  if (!(whole > 0) || !(part > 0)) return "—";
  const p = (part / whole) * 100;
  return `${p >= 10 ? Math.round(p) : p.toFixed(1).replace(".", ",")} %`;
};

/**
 * Los clientes de lo elegido en los tableros de Pronóstico (una zona, un vendedor, un canal…), cada uno con sus capas
 * en una barra y en cifras. Solo aparece con una fila elegida: sin filtro, los tableros ya lo dicen todo.
 */
export function SelectionDetail({ customers, title, note }: { customers: BreakdownCustomer[]; title: string; note?: string }) {
  const max = Math.max(1, ...customers.map(total));
  const whole = customers.reduce((n, c) => n + Math.max(0, total(c)), 0);
  return (
    <section id="detalle" className="card scroll-mt-24" data-testid="detalle-pronostico">
      <div className="card-header flex-wrap gap-2">
        <h2 className="card-title"><Tr>Detalle de</Tr> {title}</h2>
        <p className="text-xs text-muted"><Tr>Clientes de lo elegido, de mayor a menor (hasta 25).</Tr></p>
      </div>
      {customers.length === 0 ? <p className="p-6 text-center text-sm text-muted"><Tr>Sin clientes en el periodo.</Tr></p> : (
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th><Tr>Cliente</Tr></th>
                <th className="hidden min-w-40 sm:table-cell"><Tr>Composición</Tr></th>
                {REAL_LAYERS.map((l) => <th key={l.key} className="hidden text-right md:table-cell"><Tr>{l.label}</Tr></th>)}
                <th className="text-right"><Tr>Total</Tr></th>
                <th className="text-right"><Tr>Participación</Tr></th>
              </tr>
            </thead>
            <tbody>
              {customers.map((c) => {
                const sum = total(c);
                return (
                  <tr key={c.key} data-testid="cliente-del-detalle">
                    <td className="max-w-[12rem] truncate font-medium sm:max-w-72" title={c.name}>{c.name}</td>
                    <td className="hidden sm:table-cell">
                      <span className="sala-capas relative flex h-3 gap-[2px] overflow-hidden rounded-full" style={{ background: "var(--pista, transparent)" }} aria-hidden>
                        {REAL_LAYERS.map((l) => (c[l.key] > 0
                          ? <span key={l.key} className="h-full" style={{ width: `${(c[l.key] / max) * 100}%`, background: layerBackground(l) }} />
                          : null))}
                      </span>
                    </td>
                    {REAL_LAYERS.map((l) => <td key={l.key} className="num hidden text-right md:table-cell" title={formatCurrency(c[l.key])}>{c[l.key] ? formatCompactCurrency(c[l.key]) : "—"}</td>)}
                    <td className="num text-right font-semibold" title={formatCurrency(sum)}>{formatCompactCurrency(sum)}</td>
                    <td className="num text-right text-ink-2">{pct(sum, whole)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {note ? <p className="px-4 pb-3 pt-2 text-xs text-muted">{note}</p> : null}
    </section>
  );
}
