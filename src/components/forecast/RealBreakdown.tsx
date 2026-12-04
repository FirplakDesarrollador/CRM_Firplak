"use client";

import { useState, useTransition } from "react";
import { activeFilters, cleanKey, type FilterKey, type ScreenFilters } from "./screen-filters";
import Link from "next/link";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Tr } from "@/components/ui/Tr";
import { useT } from "@/lib/i18n/client";
import { formatCompactCurrency, formatCurrency } from "@/lib/format";
import { loadBreakdownCustomers, type BreakdownCustomer } from "@/lib/goals/actions";
import { REAL_LAYERS, layerBackground } from "./real-layers";

export type BreakdownRow = { key: string; invoiced: number; backlog: number; opportunities: number; projected: number };
export type BreakdownTab = { id: string; label: string; href: string; active: boolean };

export type BreakdownCut = { id: string; dimension: string; label: string; note: string; expand: "customers" | "markets" | "none" };
export type BreakdownData = (BreakdownRow & { dimension: string })[];

const MAX_ROWS = 15;
const total = (r: BreakdownRow) => r.invoiced + r.backlog + r.opportunities + r.projected;
const pct = (part: number, whole: number) => {
  if (!(whole > 0) || !(part > 0)) return "—";
  const p = (part / whole) * 100;
  return `${p >= 10 ? Math.round(p) : p.toFixed(1).replace(".", ",")} %`;
};

/** Barra con las capas de una fila, a la misma escala que las demás. */
function Layers({ row, max, label }: { row: BreakdownRow; max: number; label: string }) {
  return (
    <span className="flex h-3 gap-[2px] overflow-hidden rounded-full" style={{ background: "var(--pista, transparent)" }} role="img" aria-label={label}>
      {REAL_LAYERS.map((l) => (row[l.key] > 0
        ? <span key={l.key} className="h-full first:rounded-l-[3px] last:rounded-r-[3px]" style={{ width: `${(row[l.key] / max) * 100}%`, background: layerBackground(l) }} />
        : null))}
    </span>
  );
}

/**
 * El pronóstico real del periodo repartido por un corte (zona, canal, subgrupo o segmento, vendedor o país): cada fila
 * con sus capas en una barra y en cifras, su total y su participación. Las pestañas cambian el corte, y la flecha
 * de cada fila la abre en sus clientes.
 */
function BreakdownView({ rows, tabs, note, periodType, periodStart, dimension, userId, filters, expand, markets, onTab }: {
  rows: BreakdownRow[]; tabs: BreakdownTab[]; note?: string;
  periodType: "month" | "quarter" | "year"; periodStart: string; dimension: string; userId: string | null;
  filters: ScreenFilters;
  /** Qué abre la flecha de cada fila: sus clientes, su reparto por mercado (ya cargado) o nada. */
  expand: "customers" | "markets" | "none"; markets?: Record<string, BreakdownRow[]>;
  onTab: (id: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState<Record<string, BreakdownCustomer[] | "loading">>({});
  const [, start] = useTransition();
  const sorted = [...rows].sort((a, b) => total(b) - total(a));
  const shown: (BreakdownRow & { rest?: boolean })[] = sorted.slice(0, MAX_ROWS);
  const rest = sorted.slice(MAX_ROWS);
  if (rest.length) {
    shown.push(rest.reduce<BreakdownRow & { rest?: boolean }>((acc, r) => ({ ...acc, invoiced: acc.invoiced + r.invoiced, backlog: acc.backlog + r.backlog, opportunities: acc.opportunities + r.opportunities, projected: acc.projected + r.projected }),
      { key: `${t("Otros")} (${rest.length})`, invoiced: 0, backlog: 0, opportunities: 0, projected: 0, rest: true }));
  }
  const whole = sorted.reduce((n, r) => n + Math.max(0, total(r)), 0);
  const max = Math.max(1, ...shown.map((r) => total(r)));
  const active = tabs.find((x) => x.active);
  const layersLabel = (r: BreakdownRow) => REAL_LAYERS.map((l) => `${t(l.label)} ${formatCompactCurrency(r[l.key])}`).join(", ");
  const toggle = (key: string) => {
    if (open[key]) return setOpen(({ [key]: _closed, ...others }) => others);
    if (expand === "markets") return setOpen((prev) => ({ ...prev, [key]: (markets?.[key] ?? []).map((m) => ({ ...m, name: m.key })) }));
    setOpen((prev) => ({ ...prev, [key]: "loading" }));
    start(async () => {
      const customers = await loadBreakdownCustomers(periodType, periodStart, dimension, key, userId, activeFilters(filters)).catch(() => []);
      setOpen((prev) => (prev[key] ? { ...prev, [key]: customers } : prev));
    });
  };
  return (
    <section id="composicion" className="card scroll-mt-24" aria-label={t("Composición del pronóstico")}>
      <div className="card-header flex-wrap gap-2">
        <h2 className="card-title"><Tr>Composición del pronóstico</Tr></h2>
        <nav aria-label={t("Corte")} className="segmented max-w-full flex-wrap">
          {tabs.map((tab) => (
            <Link key={tab.id} href={tab.href} scroll={false} aria-current={tab.active ? "page" : undefined} prefetch={false}
              onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); onTab(tab.id); }}
              className={`btn btn-sm border-0 ${tab.active ? "bg-brand text-[var(--brand-contrast)] hover:bg-brand" : "btn-ghost"}`}>
              {tab.label}
            </Link>
          ))}
        </nav>
      </div>
      {shown.length === 0 ? <p className="p-6 text-center text-sm text-muted"><Tr>Sin datos en el periodo.</Tr></p> : (
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>{active?.label}</th>
                <th className="hidden min-w-40 sm:table-cell"><Tr>Composición</Tr></th>
                {REAL_LAYERS.map((l) => <th key={l.key} className="hidden text-right md:table-cell"><Tr>{l.label}</Tr></th>)}
                <th className="text-right"><Tr>Total</Tr></th>
                <th className="text-right"><Tr>Participación</Tr></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const sum = total(r);
                const detail = open[r.key];
                return [
                  <tr key={r.key}>
                    <td className="max-w-[12rem] font-medium sm:max-w-64">
                      {r.rest || expand === "none" ? <span className={`block truncate ${expand === "none" ? "" : "pl-7"}`} title={cleanKey(r.key)}>{cleanKey(r.key)}</span> : (
                        <button type="button" onClick={() => toggle(r.key)} aria-expanded={Boolean(detail)}
                          title={t(expand === "markets" ? (detail ? "Ocultar mercados" : "Ver mercados") : (detail ? "Ocultar clientes" : "Ver clientes"))}
                          className="flex w-full items-center gap-1.5 rounded-md py-0.5 text-left hover:bg-[color-mix(in_srgb,var(--brand)_6%,transparent)]">
                          {detail ? <ChevronDown size={15} className="shrink-0 text-muted" aria-hidden /> : <ChevronRight size={15} className="shrink-0 text-muted" aria-hidden />}
                          <span className="truncate">{cleanKey(r.key)}</span>
                        </button>
                      )}
                    </td>
                    <td className="hidden sm:table-cell"><Layers row={r} max={max} label={layersLabel(r)} /></td>
                    {REAL_LAYERS.map((l) => <td key={l.key} className="num hidden text-right md:table-cell" title={formatCurrency(r[l.key])}>{r[l.key] ? formatCompactCurrency(r[l.key]) : "—"}</td>)}
                    <td className="num text-right font-semibold" title={formatCurrency(sum)}>{formatCompactCurrency(sum)}</td>
                    <td className="num text-right text-ink-2">{pct(sum, whole)}</td>
                  </tr>,
                  detail === "loading" ? (
                    <tr key={`${r.key}/cargando`}><td colSpan={8} className="py-2 pl-9 text-xs text-muted"><Tr>Cargando…</Tr></td></tr>
                  ) : Array.isArray(detail) ? (detail.length === 0
                    ? <tr key={`${r.key}/vacio`}><td colSpan={8} className="py-2 pl-9 text-xs text-muted"><Tr>{expand === "markets" ? "Sin datos en el periodo." : "Sin clientes en el periodo."}</Tr></td></tr>
                    : detail.map((c) => {
                      const cs = total(c);
                      return (
                        <tr key={`${r.key}/${c.key}`} className="bg-[color-mix(in_srgb,var(--brand)_3%,transparent)] text-sm" data-testid={expand === "markets" ? "mercado-del-corte" : "cliente-del-corte"}>
                          <td className="max-w-[12rem] truncate pl-9 sm:max-w-64" title={c.name}>{expand === "markets" ? t(c.name) : c.name}</td>
                          <td className="hidden sm:table-cell"><Layers row={c} max={max} label={layersLabel(c)} /></td>
                          {REAL_LAYERS.map((l) => <td key={l.key} className="num hidden text-right md:table-cell" title={formatCurrency(c[l.key])}>{c[l.key] ? formatCompactCurrency(c[l.key]) : "—"}</td>)}
                          <td className="num text-right" title={formatCurrency(cs)}>{formatCompactCurrency(cs)}</td>
                          {/* Participación del cliente dentro de su fila (zona, canal…). */}
                          <td className="num text-right text-muted">{pct(cs, sum)}</td>
                        </tr>
                      );
                    })) : null,
                ];
              })}
            </tbody>
          </table>
        </div>
      )}
      {note && <p className="px-4 pb-3 pt-2 text-xs text-muted">{note}{" "}
        {expand === "customers" && <Tr>La flecha de cada fila la abre en sus clientes (hasta 25); su porcentaje es dentro de la fila.</Tr>}
        {expand === "markets" && <Tr>La flecha de cada canal lo abre en mercado nacional e internacional; su porcentaje es dentro del canal.</Tr>}</p>}
    </section>
  );
}

/**
 * La composición en tabla, con sus hojas. Las hojas cambian al instante: los datos de todas llegan juntos. Los filtros
 * son los de toda la página (barra de arriba y tableros): si el corte de la hoja tiene una fila elegida, se muestra
 * solo esa. La dirección de la página refleja la hoja.
 */
export function RealBreakdown({ data, cuts, initialCut, periodType, periodStart, userId, filters, baseHref }: {
  data: BreakdownData; cuts: BreakdownCut[]; initialCut: string;
  periodType: "month" | "quarter" | "year"; periodStart: string; userId: string | null;
  filters: ScreenFilters; /** Dirección de la página con sus filtros, sin la hoja. */ baseHref: string;
}) {
  const [cutId, setCutId] = useState(initialCut);
  const cut = cuts.find((c) => c.id === cutId) ?? cuts[0];
  const href = (id: string) => `${baseHref}&corte=${id}#composicion`;
  const strip = ({ dimension: _dimension, ...row }: BreakdownData[number]) => row;
  const markets: Record<string, BreakdownRow[]> = {};
  for (const r of data.filter((x) => x.dimension === "channel_market")) {
    const [ch, mk] = r.key.split("|");
    (markets[ch] ??= []).push({ ...strip(r), key: mk });
  }
  for (const list of Object.values(markets)) list.sort((a, b) => b.key.localeCompare(a.key));
  const onTab = (id: string) => {
    setCutId(id);
    window.history.replaceState(null, "", href(id));
  };
  const picked = filters[cut.dimension as FilterKey] ?? null;
  return (
    <BreakdownView key={cut.id} rows={data.filter((r) => r.dimension === cut.dimension && (!picked || r.key === picked)).map(strip)}
      tabs={cuts.map((c) => ({ id: c.id, label: c.label, href: href(c.id), active: c.id === cut.id }))}
      note={cut.note} periodType={periodType} periodStart={periodStart} dimension={cut.dimension} userId={userId}
      filters={filters} expand={cut.expand} markets={markets} onTab={onTab} />
  );
}
