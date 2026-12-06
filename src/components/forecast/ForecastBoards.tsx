"use client";

import { useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { X } from "lucide-react";
import { useT } from "@/lib/i18n/client";
import { formatCompactCurrency, formatCurrency } from "@/lib/format";
import { REAL_LAYERS, layerBackground } from "./real-layers";
import { FILTER_KEYS, FILTER_PARAMS, cleanKey, type FilterKey, type ScreenFilters } from "./screen-filters";

type Row = { dimension: string; key: string; invoiced: number; backlog: number; opportunities: number; projected: number };
const total = (r: Row) => r.invoiced + r.backlog + r.opportunities + r.projected;

/** Cambia un filtro en la dirección de la página sin mover la pantalla; `busy` mientras llega lo filtrado. */
function useFilterNav() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [busy, start] = useTransition();
  const set = (patch: Partial<Record<FilterKey, string | null>>) => {
    const qs = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) qs.set(FILTER_PARAMS[k as FilterKey], v); else qs.delete(FILTER_PARAMS[k as FilterKey]);
    }
    start(() => router.push(`${pathname}?${qs}`, { scroll: false }));
  };
  return { set, busy };
}

const BOARDS: { dimension: string; filter: FilterKey; title: string }[] = [
  { dimension: "channel", filter: "channel", title: "Pronóstico por canal" },
  { dimension: "zone", filter: "zone", title: "Pronóstico por zona" },
  { dimension: "seller", filter: "seller", title: "Pronóstico por vendedor" },
  { dimension: "group", filter: "group", title: "Pronóstico por subgrupo o segmento" },
  { dimension: "country", filter: "country", title: "Pronóstico por país" },
];

/**
 * El pronóstico repartido en tableros, como en Indicadores: al tocar una fila, toda la página queda filtrada por
 * ella (titular, capas, gráfica y los demás tableros); el tablero tocado sigue mostrando sus filas, con las no
 * elegidas atenuadas. Tocar de nuevo quita el filtro.
 */
export function ForecastBoards({ data, filters }: { data: Row[]; filters: ScreenFilters }) {
  const t = useT();
  const { set, busy } = useFilterNav();
  const boards = BOARDS.map((b) => ({ ...b, rows: data.filter((r) => r.dimension === b.dimension && total(r) > 0).sort((a, c) => total(c) - total(a)) }))
    .filter((b) => b.rows.length > 0);
  if (!boards.length) return null;
  return (
    <div className={`grid gap-4 transition-opacity md:grid-cols-2 xl:grid-cols-4 ${busy ? "opacity-60" : ""}`} aria-busy={busy} data-testid="tableros-pronostico">
      {boards.map((b) => {
        const picked = filters[b.filter];
        const max = Math.max(1, ...b.rows.map(total));
        const whole = b.rows.reduce((n, r) => n + total(r), 0);
        return (
          <section key={b.dimension} className="glass min-w-0 p-5" aria-label={t(b.title)}>
            <div className="mb-2 flex items-baseline justify-between gap-2">
              <h3 className="card-title">{t(b.title)}</h3>
              <p className="shrink-0 text-xs text-muted">{t("Toca para filtrar")}</p>
            </div>
            <ul className="scroll-lista -mx-2 max-h-64 space-y-0.5 overflow-y-auto" aria-label={t(b.title)}>
              {b.rows.map((r) => {
                const on = picked === r.key, sum = total(r);
                return (
                  <li key={r.key}>
                    <button type="button" aria-pressed={on} onClick={() => set({ [b.filter]: on ? null : r.key })}
                      title={[`${cleanKey(r.key)}: ${formatCurrency(sum)}`, ...REAL_LAYERS.filter((l) => r[l.key] > 0).map((l) => `${t(l.label)}: ${formatCurrency(r[l.key])}`)].join("\n")}
                      className={`grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1 rounded-lg px-2 py-1.5 text-left transition-opacity hover:bg-[color-mix(in_srgb,var(--brand)_8%,transparent)] ${picked && !on ? "opacity-45" : ""}`}>
                      <span className="truncate text-sm">{cleanKey(r.key)}</span>
                      <span className="num whitespace-nowrap text-sm font-medium">{formatCompactCurrency(sum)}
                        <span className="ml-1.5 text-xs font-normal text-muted">{whole > 0 ? `${Math.round((sum / whole) * 100)} %` : ""}</span></span>
                      <span className="sala-capas relative col-span-2 flex h-2 gap-[2px] overflow-hidden rounded-full" style={{ background: "var(--pista, transparent)" }} aria-hidden>
                        {REAL_LAYERS.map((l) => (r[l.key] > 0
                          ? <span key={l.key} className="h-full" style={{ width: `${(r[l.key] / max) * 100}%`, background: layerBackground(l) }} />
                          : null))}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

const CHIP_LABEL: Record<FilterKey, string> = { market: "Mercado", channel: "Canal", zone: "Zona", seller: "Vendedor", group: "Subgrupo o segmento", country: "País" };

/** Mercado y canal en la barra de arriba, y lo elegido en los tableros como fichas que se quitan con un toque. */
export function ForecastFilters({ filters, channels }: { filters: ScreenFilters; channels: string[] }) {
  const t = useT();
  const { set, busy } = useFilterNav();
  const chips = FILTER_KEYS.filter((k) => k !== "market" && k !== "channel" && filters[k]);
  const any = FILTER_KEYS.some((k) => filters[k]);
  return (
    <div className={`flex flex-wrap items-center gap-2 transition-opacity ${busy ? "opacity-60" : ""}`} aria-busy={busy} data-testid="filtros-pronostico">
      <select className="select w-auto" aria-label={t("Mercado")} value={filters.market ?? ""} onChange={(e) => set({ market: e.target.value || null })}>
        <option value="">{t("Todos los mercados")}</option>
        <option value="nacional">{t("Nacional")}</option>
        <option value="internacional">{t("Internacional")}</option>
      </select>
      <select className="select w-auto" aria-label={t("Canal")} value={filters.channel ?? ""} onChange={(e) => set({ channel: e.target.value || null })}>
        <option value="">{t("Todos los canales")}</option>
        {/* Un canal elegido en su tablero que no está en la lista (por ejemplo «Sin canal») también se muestra. */}
        {[...new Set([...channels, ...(filters.channel ? [filters.channel] : [])])].map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
      {chips.map((k) => (
        <button key={k} type="button" className="sala-pill" onClick={() => set({ [k]: null })} title={t("Quitar filtro")}>
          <span>{t(CHIP_LABEL[k])}:</span> <b>{cleanKey(filters[k]!)}</b> <X size={13} aria-hidden />
        </button>
      ))}
      {any && (
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => set(Object.fromEntries(FILTER_KEYS.map((k) => [k, null])))}>{t("Limpiar filtros")}</button>
      )}
    </div>
  );
}
