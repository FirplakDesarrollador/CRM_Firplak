"use client";

import { properName } from "@/lib/sap/proper-name";
import { AlVer } from "@/components/dashboard/AlVer";
import { Tr } from "@/components/ui/Tr";
import { useT } from "@/lib/i18n/client";
import { useMoney } from "@/lib/sap/currency";
import type { SalesSlice } from "@/lib/sap/sales";
import { Growth } from "./SapSalesTop";
import { Aro, goalTone } from "@/components/sala/Aro";

/** Participación de una parte en un total, como «12,3 %» (sin decimales desde 10 %). Vacío si no hay total. */
export function share(part: number, whole: number) {
  if (!(whole > 0) || !(part > 0)) return "";
  const pct = (part / whole) * 100;
  return `${pct >= 10 ? Math.round(pct) : pct.toFixed(1).replace(".", ",")} %`;
}

/**
 * Lista ordenada de un corte de las ventas (familia, subgrupo o asesor): cada fila con su barra, su valor, su
 * participación en la venta neta del corte y su crecimiento. Cada fila se toca para filtrar los demás tableros; lo
 * elegido queda marcado y lo demás, atenuado.
 */
function SliceRows({ title, items, color, basis, picked, onToggle, columns = false, sub, label = (key) => key, mark, tone }: {
  title: string; items: SalesSlice[]; color: string; basis: string; picked: string[]; onToggle: (key: string) => void;
  columns?: boolean; sub?: (item: SalesSlice) => React.ReactNode; label?: (key: string) => string;
  /** Lo que va en lugar del número de orden (el aro de cumplimiento del asesor). */
  mark?: (item: SalesSlice) => React.ReactNode; tone?: string;
}) {
  const t = useT();
  const money = useMoney();
  // Sobre la venta neta del corte: una fila en negativo (notas crédito) resta, como en el total de ventas.
  const total = items.reduce((n, i) => n + Number(i.amount), 0);
  const max = Math.max(1, ...items.map((i) => Number(i.amount)));
  if (!items.length) return <p className="py-6 text-center text-sm text-muted"><Tr>Sin datos en el periodo.</Tr></p>;
  return (
    <AlVer><ul className={`gap-x-10 space-y-1 ${columns && items.length > 6 ? "xl:columns-2" : ""}`} aria-label={title}>
      {items.map((item, i) => {
        const amount = Number(item.amount);
        const on = picked.includes(item.key);
        const dim = picked.length > 0 && !on;
        return (
          <li key={item.key} className="break-inside-avoid">
            <button type="button" aria-pressed={on} onClick={() => onToggle(item.key)}
              title={`${money.full(amount)} · ${t(on ? "Toca para quitar el filtro" : "Toca para filtrar")}`}
              className={`grid w-full ${mark ? "grid-cols-[2.1rem_minmax(0,1fr)_auto_3rem_4rem]" : "grid-cols-[1.25rem_minmax(0,1fr)_auto_3rem_4rem]"} items-center gap-2 rounded-lg px-1 py-1 text-left transition-opacity hover:bg-[color-mix(in_srgb,var(--brand)_6%,transparent)] ${on ? "bg-[color-mix(in_srgb,var(--brand)_10%,transparent)]" : ""} ${dim ? "opacity-45" : ""}`}>
              {mark?.(item) ?? <span className="num text-xs text-muted">{i + 1}</span>}
              <span className="min-w-0">
                {/* En el celular el detalle baja a su propio renglón: al lado del nombre no cabía y se montaba sobre el valor. */}
                <span className="flex flex-col sm:flex-row sm:items-baseline sm:gap-2">
                  <span className={`truncate text-sm ${on ? "font-semibold" : "font-medium"}`}>{properName(label(item.key))}</span>
                  <span className="min-w-0 text-xs text-muted sm:max-w-[60%] sm:shrink-0 sm:truncate" data-detalle>{sub ? sub(item) : <>{item.customers} {t(item.customers === 1 ? "cliente" : "clientes")}</>}</span>
                </span>
                <span className="sala-pista mt-1" aria-hidden>
                  <span className="chart-crece-x block h-[6px] rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none" data-tono={tone}
                    style={{ width: `${Math.max(amount > 0 ? 1.5 : 0, (Math.max(0, amount) / max) * 100)}%`, background: color, "--i": i } as React.CSSProperties} />
                </span>
              </span>
              <span className="num whitespace-nowrap text-sm font-semibold" data-valor>{money.compact(amount)}</span>
              <span className="num whitespace-nowrap text-right text-xs font-medium text-ink-2">{share(amount, total)}</span>
              <span className="text-right"><Growth amount={amount} prev={item.prev === null ? null : Number(item.prev)} basis={basis} /></span>
            </button>
          </li>
        );
      })}
    </ul></AlVer>
  );
}

/** El segmento de un constructor se guarda con su prefijo; en pantalla va solo el segmento. */
export const groupLabel = (key: string) => key.replace(/^Constructores · /, "");

type Pick = { picked: string[]; onToggle: (key: string) => void };

/** Ventas por familia de productos. */
export function SalesByFamily({ items, basis, ...pick }: { items: SalesSlice[]; basis: string } & Pick) {
  const t = useT();
  return <SliceRows title={t("Ventas facturadas por familia de productos")} items={items} color="var(--brand)" basis={basis} {...pick} />;
}

/** Ventas por subgrupo de cliente; los constructores del mercado nacional, por segmento. */
export function SalesByGroup({ items, basis, ...pick }: { items: SalesSlice[]; basis: string } & Pick) {
  const t = useT();
  return <SliceRows title={t("Ventas facturadas por subgrupo o segmento")} items={items} color="var(--accent)" basis={basis} label={groupLabel} tone="oliva" {...pick} />;
}

/**
 * Ventas por asesor: el vendedor de SAP de cada factura, con el usuario del CRM con el que está relacionado.
 * Un vendedor que todavía no se ha relacionado con nadie lo dice, para que el administrador lo relacione.
 */
export function SalesBySeller({ items, basis, goals, ...pick }: { items: SalesSlice[]; basis: string; goals?: { elapsed: number; byUser: Record<string, number> } } & Pick) {
  const t = useT();
  // Con metas por asesor, cada fila lleva el aro de su cumplimiento del periodo (es de la meta completa, no de lo filtrado).
  const withGoals = goals && items.some((i) => i.user && goals.byUser[i.user] !== undefined);
  return (
    <SliceRows title={t("Ventas facturadas por asesor")} items={items} color="var(--brand)" basis={basis} columns {...pick}
      mark={withGoals ? (item) => {
        const pct = item.user ? goals.byUser[item.user] : undefined;
        return pct === undefined ? <span className="sala-aro" aria-hidden /> : <Aro pct={pct} tone={goalTone(pct, goals.elapsed)} label={`${t("Cumplimiento de la meta")}: ${Math.round(pct * 100)} %`} />;
      } : undefined}
      sub={(item) => (item.user
        ? <>{item.user} · {item.customers} {t(item.customers === 1 ? "cliente" : "clientes")}</>
        : <><span className="font-medium text-warning">{t("Sin relacionar")}</span> · {item.customers} {t(item.customers === 1 ? "cliente" : "clientes")}</>)} />
  );
}
