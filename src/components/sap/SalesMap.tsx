"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { ChevronLeft } from "lucide-react";
import { Tr } from "@/components/ui/Tr";
import { useLocale, useT } from "@/lib/i18n/client";
import { formatCompactCurrency, formatCompactUsd, formatCurrency, formatDate } from "@/lib/format";
import { loadSalesCountry, type SalesCountryCustomer, type SalesFilters, type SalesSlice, type SalesSummary } from "@/lib/sap/sales";
import { COUNTRY_ALIASES, COUNTRY_LL } from "./globe-countries";
import { SalesGlobe } from "./SalesGlobe";
import { groupName } from "./SapSalesExplorer";

// Panel tipo centro de control, siempre oscuro (en tema claro y oscuro): navy de la app con líneas de luz azul y el
// origen en oliva. Los colores son propios del panel, no del tema.
const C = { line: "#6fb4e0", glow: "#7fd0ff", text: "#f2f9ff", soft: "#9cbbd0", dim: "#7f97aa", home: "#c5d59a", up: "#9fe0b0", down: "#ffb4a8" };

const norm = (name: string) => {
  const key = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\./g, "").toLowerCase().trim().replace(/\s+/g, " ");
  return COUNTRY_ALIASES[key] ?? key;
};
const pct = (part: number, whole: number) => {
  if (!(whole > 0) || !(part > 0)) return "";
  const p = (part / whole) * 100;
  return `${p.toFixed(1).replace(".", ",").replace(/,0$/, "")} %`;
};
const growth = (amount: number, prev: number | null) => {
  if (prev === null || prev <= 0) return null;
  const g = ((amount - prev) / prev) * 100;
  return { text: `${g > 0 ? "+" : g < 0 ? "−" : ""}${Math.abs(g) >= 10 ? Math.round(Math.abs(g)) : Math.abs(g).toFixed(1).replace(".", ",")} %`, up: g >= 0 };
};

/**
 * Ventas por país del mercado internacional sobre el globo: un punto por país donde se vende, con su participación.
 * Al elegir un país (en el globo o en la lista) el globo gira y se acerca, el panel muestra sus principales clientes
 * y los demás tableros se filtran por él.
 */
export function SalesMap({ items, intl, grandTotal, usdFrom, basis, from, to, owner, filters, selected, onSelect, loading = false }: {
  items: SalesSlice[]; intl: SalesSummary["intl"]; grandTotal: number; usdFrom: string | null; basis: string;
  from: string; to: string; owner: string | null; filters: SalesFilters;
  /** El país elegido lo lleva quien usa el mapa: al elegirlo, los demás tableros se filtran por él. */
  selected: string | null; onSelect: (key: string | null) => void;
  /** Mientras llegan datos nuevos, una línea de luz arriba del panel (el panel no se atenúa). */
  loading?: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  // En dólares (pesos de cada factura entre la TRM de su día) si hay TRM para todo el periodo; si no, en pesos.
  const inUsd = items.length > 0 && items.every((i) => i.usd !== null && i.usd !== undefined);
  const money = inUsd ? formatCompactUsd : formatCompactCurrency;
  const points = useMemo(() => items.map((item, rank) => {
    const key = norm(item.key);
    const ll = COUNTRY_LL[key];
    const amount = Number(item.amount);
    // Con dólares, la comparación también va en dólares si el periodo de comparación tiene TRM.
    const prevUsd = item.prev_usd === null || item.prev_usd === undefined ? null : Number(item.prev_usd);
    const prevCop = item.prev === null ? null : Number(item.prev);
    const usdCompare = inUsd && prevUsd !== null && (prevUsd > 0 || !(prevCop && prevCop > 0));
    return {
      ...item, amount, rank, norm: key, lon: ll?.[0] ?? null, lat: ll?.[1] ?? null, span: ll?.[2] ?? 60,
      value: inUsd ? Number(item.usd) : amount,
      growthNow: usdCompare ? Number(item.usd) : amount, growthPrev: usdCompare ? prevUsd : prevCop,
    };
  }), [items, inUsd]);
  const total = points.reduce((n, c) => n + Math.max(0, c.value), 0);
  const max = Math.max(1, ...points.map((c) => c.value));
  // Total del mercado internacional (con la selección de los demás tableros) y su crecimiento.
  const marketValue = inUsd && intl?.usd !== null && intl?.usd !== undefined ? Number(intl.usd) : Number(intl?.amount ?? total);
  const marketUsdCompare = inUsd && intl?.prev_usd !== null && intl?.prev_usd !== undefined && Number(intl.prev_usd) > 0;
  const marketGrowth = intl ? growth(marketUsdCompare ? Number(intl.usd) : Number(intl.amount), marketUsdCompare ? Number(intl.prev_usd) : intl.prev === null ? null : Number(intl.prev)) : null;
  const customers = Number(intl?.customers ?? 0);

  const [rows, setRows] = useState<SalesCountryCustomer[] | "loading">("loading");
  const [, start] = useTransition();
  const pick = (key: string | null) => onSelect(key);
  // Al cambiar el país elegido (aquí o quitando el filtro arriba) se cargan sus clientes con la selección de los demás tableros.
  const filtersKey = JSON.stringify({ ...filters, countries: [], customers: [] });
  useEffect(() => {
    if (!selected) return;
    let alive = true;
    start(async () => {
      const data = await loadSalesCountry(selected, from, to, owner, filters).catch(() => []);
      if (alive) setRows(data);
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- los filtros entran por su texto
  }, [selected, from, to, owner, filtersKey]);
  const current = selected ? points.find((c) => c.key === selected) ?? null : null;
  const globePoints = useMemo(() => points.map((c) => ({ key: c.key, norm: c.norm, rank: c.rank, value: c.value, share: pct(c.value, total), lon: c.lon, lat: c.lat, span: c.span })), [points, total]);

  return (
    <div className="mapa-hud relative grid gap-x-5 gap-y-3 overflow-hidden rounded-2xl p-5 shadow-lg lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]"
      style={{ background: "radial-gradient(120% 90% at 30% 20%, #0f2a42 0%, #081420 55%, #04090f 100%)", color: "#d5e3ed" }}>
      {loading && <span className="mapa-cargando absolute inset-x-0 top-0 h-[2px]" aria-hidden />}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 lg:col-span-2">
        <h3 className="text-base font-medium" style={{ color: C.text }}><Tr>Ventas facturadas por país</Tr></h3>
        <span className="text-[10px] uppercase tracking-[0.18em]" style={{ color: C.line }}><Tr>Mercado internacional</Tr></span>
      </div>
      <SalesGlobe points={globePoints} total={total} selected={selected} onSelect={pick} />

      <div className="min-w-0 px-1 pt-1">
        {!current ? (
          <>
            <p className="text-[10px] uppercase tracking-[0.18em]" style={{ color: C.line }}><Tr>Ventas del periodo</Tr></p>
            <p className="num mt-1 text-4xl font-light" style={{ color: C.text }} data-testid="mapa-total">{money(marketValue)}</p>
            {inUsd
              ? <p className="num text-xs" style={{ color: C.soft }}>{formatCompactCurrency(Number(intl?.amount ?? 0))} COP · <Tr>en dólares con la TRM del día de cada factura</Tr></p>
              : usdFrom ? <p className="text-xs" style={{ color: C.dim }}>{t("En pesos: solo hay TRM para pasar a dólares desde")} {formatDate(usdFrom, locale)}.</p> : null}
            <dl className="my-4 flex flex-wrap gap-x-7 gap-y-2 border-b pb-4" style={{ borderColor: "rgba(111,180,224,.18)" }}>
              {[[String(items.length), t(items.length === 1 ? "País" : "Países")], [String(customers), t(customers === 1 ? "Cliente" : "Clientes")],
                [pct(Number(intl?.amount ?? 0), grandTotal) || "—", t("De la venta del periodo")]].map(([v, l]) => (
                <div key={l}><dd className="num text-xl" style={{ color: C.text }}>{v}</dd><dt className="text-[10px] uppercase tracking-[0.14em]" style={{ color: C.soft }}>{l}</dt></div>
              ))}
              {marketGrowth && (
                <div title={basis} data-testid="mapa-crecimiento">
                  <dd className="num text-xl" style={{ color: marketGrowth.up ? C.up : C.down }}>{marketGrowth.text}</dd>
                  <dt className="text-[10px] uppercase tracking-[0.14em]" style={{ color: C.soft }}><Tr>Crecimiento</Tr></dt>
                </div>
              )}
            </dl>
            <ul aria-label={t("Ventas facturadas por país")} className="max-h-[26rem] overflow-y-auto pr-1">
              {points.map((c) => (
                <li key={c.key}>
                  <button type="button" onClick={() => pick(c.key)}
                    className="grid w-full grid-cols-[1.4rem_minmax(0,7.5rem)_minmax(1rem,1fr)_auto_3.4rem] items-center gap-2.5 rounded-md border-b px-1 py-1.5 text-left text-[13px] hover:bg-white/5 focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#7fd0ff]"
                    style={{ borderColor: "rgba(111,180,224,.08)" }} title={formatCurrency(c.amount)} aria-pressed={selected === c.key}>
                    <span className="num text-[10px] opacity-70" style={{ color: C.line }}>{String(c.rank + 1).padStart(2, "0")}</span>
                    <span className="truncate" style={{ color: "#d5e3ed" }}>{c.key}</span>
                    <span className="h-[3px] rounded-full" style={{ background: "rgba(111,180,224,.12)" }} aria-hidden>
                      <span className="chart-crece-x block h-full rounded-full" style={{ width: `${Math.max(2, (Math.max(0, c.value) / max) * 100)}%`, background: "linear-gradient(90deg,#3f86b4,#7fd0ff)", "--i": c.rank } as React.CSSProperties} />
                    </span>
                    <span className="num whitespace-nowrap text-right" style={{ color: "#d5e3ed" }}>{money(c.value)}</span>
                    <span className="num whitespace-nowrap text-right font-semibold" style={{ color: C.text }}>{pct(c.value, total)}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[11px] leading-relaxed" style={{ color: C.dim }}>
              <Tr>Cada punto es un país donde vendemos; su tamaño y el porcentaje son su participación en la venta internacional. Arrastra el globo para girarlo; elige un país para acercarte y ver sus principales clientes.</Tr>
            </p>
          </>
        ) : (
          <>
            <button type="button" onClick={() => pick(null)} className="inline-flex items-center gap-1 rounded text-xs tracking-wide hover:underline focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#7fd0ff]" style={{ color: C.glow }}>
              <ChevronLeft size={14} aria-hidden /> <Tr>Volver a América</Tr>
            </button>
            <div className="mt-3 rounded-xl border p-4" style={{ background: "rgba(111,180,224,.07)", borderColor: "rgba(111,180,224,.22)" }} aria-live="polite">
              <p className="text-[10px] uppercase tracking-[0.18em]" style={{ color: C.line }}><Tr>País seleccionado</Tr></p>
              <h4 className="text-2xl" style={{ color: C.text }}>{current.key}</h4>
              <dl className="mt-3 flex flex-wrap gap-x-7 gap-y-2">
                <div><dd className="num text-xl" style={{ color: C.text }} title={formatCurrency(current.amount)}>{money(current.value)}</dd><dt className="text-[10px] uppercase tracking-[0.14em]" style={{ color: C.soft }}><Tr>Ventas del periodo</Tr></dt>
                  {inUsd && <dd className="num text-[11px]" style={{ color: C.dim }}>{formatCompactCurrency(current.amount)} COP</dd>}</div>
                <div><dd className="num text-xl" style={{ color: C.text }}>{pct(current.value, total)}</dd><dt className="text-[10px] uppercase tracking-[0.14em]" style={{ color: C.soft }}><Tr>Participación</Tr></dt></div>
                <div><dd className="num text-xl" style={{ color: C.text }}>{current.customers}</dd><dt className="text-[10px] uppercase tracking-[0.14em]" style={{ color: C.soft }}>{t(current.customers === 1 ? "Cliente" : "Clientes")}</dt></div>
                {(() => { const g = growth(current.growthNow, current.growthPrev); return g ? (
                  <div title={basis}><dd className="num text-xl" style={{ color: g.up ? C.up : C.down }}>{g.text}</dd><dt className="text-[10px] uppercase tracking-[0.14em]" style={{ color: C.soft }}><Tr>Crecimiento</Tr></dt></div>
                ) : null; })()}
              </dl>
              {current.lon === null && <p className="mt-2 text-[11px]" style={{ color: C.dim }}><Tr>Este país todavía no está ubicado en el globo.</Tr></p>}
            </div>
            <p className="mt-5 text-[10px] uppercase tracking-[0.18em]" style={{ color: C.line }}><Tr>Principales clientes</Tr></p>
            {rows === "loading" ? <p className="py-3 text-xs" style={{ color: C.dim }}><Tr>Cargando…</Tr></p> : (
              <ul aria-label={`${t("Principales clientes")} · ${current.key}`}>
                {rows.length === 0 && <li className="py-3 text-xs" style={{ color: C.dim }}><Tr>Sin ventas en el periodo.</Tr></li>}
                {rows.map((r, i) => (
                  <li key={r.key} className="grid grid-cols-[1.4rem_minmax(0,1fr)_auto_3.4rem] items-baseline gap-2.5 border-b px-1 py-2 text-[13px]" style={{ borderColor: "rgba(111,180,224,.08)" }}>
                    <span className="num text-[10px] opacity-70" style={{ color: C.line }}>{String(i + 1).padStart(2, "0")}</span>
                    <span className="truncate" style={{ color: "#d5e3ed" }}>{groupName(r.names ?? []) || r.key}{r.branches > 1 && <span className="ml-2 text-[11px]" style={{ color: C.dim }}>{r.branches} {t("sucursales")}</span>}</span>
                    <span className="num whitespace-nowrap text-right" style={{ color: "#d5e3ed" }} title={formatCurrency(r.amount)}>{inUsd && r.usd !== null ? formatCompactUsd(r.usd) : formatCompactCurrency(r.amount)}</span>
                    <span className="num whitespace-nowrap text-right font-semibold" style={{ color: C.text }}>{pct(r.amount, current.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}
