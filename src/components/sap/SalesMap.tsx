"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";
import { Tr } from "@/components/ui/Tr";
import { useLocale, useT } from "@/lib/i18n/client";
import { formatCompactCurrency, formatCompactUsd, formatCurrency, formatDate } from "@/lib/format";
import { loadSalesCountry, loadSalesPlace, loadZoneDepartments, type SalesCountryCustomer, type SalesPlaceProfile, type SalesFilters, type SalesSlice, type SalesSummary } from "@/lib/sap/sales";
import { COUNTRY_ALIASES, COUNTRY_LL } from "./globe-countries";
import { placeKey, SalesGlobe, type GlobeRegion } from "./SalesGlobe";
import { groupName } from "./SapSalesExplorer";
import { properName } from "@/lib/sap/proper-name";
import type { SalesGroup } from "./SapSalesTop";

// Panel tipo centro de control, siempre oscuro (en tema claro y oscuro): navy de la app con líneas de luz azul y el
// origen en oliva. Los colores son propios del panel, no del tema.
export const C = { line: "#6fb4e0", glow: "#7fd0ff", text: "#f2f9ff", soft: "#9cbbd0", dim: "#7f97aa", home: "#c5d59a", up: "#9fe0b0", down: "#ffb4a8" };

export const norm = (name: string) => {
  const key = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\./g, "").toLowerCase().trim().replace(/\s+/g, " ");
  return COUNTRY_ALIASES[key] ?? key;
};
export const pct = (part: number, whole: number) => {
  if (!(whole > 0) || !(part > 0)) return "";
  // En el mapa los porcentajes van enteros (pedido de Luis): caben más datos por fila. Lo que no llega a 0,5 % se dice así.
  const p = (part / whole) * 100;
  return p < 0.5 ? "<1 %" : `${Math.round(p)} %`;
};
/** Dólares con todos sus dígitos y sin centavos: «US$2,712,345». */
export const formatFullUsd = (v: number) => `${v < 0 ? "−" : ""}US$${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(Math.abs(v))}`;
export const growth = (amount: number, prev: number | null) => {
  if (prev === null || prev <= 0) return null;
  const g = Math.round(((amount - prev) / prev) * 100);
  // Entero y con tope: un cliente que pasó de casi nada a mucho no necesita «+12.480 %».
  return { text: `${g > 0 ? "+" : g < 0 ? "−" : ""}${Math.min(999, Math.abs(g))} %`, up: g >= 0 };
};
/** Con qué se compara una fila: en dólares si el periodo de comparación tiene TRM; si no, en pesos. */
const basisOf = (usd: boolean, amount: number, amountUsd: number | null | undefined, prev: number | null | undefined, prevUsd: number | null | undefined) => {
  const p = prev === null || prev === undefined ? null : Number(prev), pu = prevUsd === null || prevUsd === undefined ? null : Number(prevUsd);
  const inUsd = usd && amountUsd !== null && amountUsd !== undefined && pu !== null && (pu > 0 || !(p && p > 0));
  return { now: inUsd ? Number(amountUsd) : amount, prev: inUsd ? pu : p };
};
/** Celda de crecimiento de una fila: el porcentaje; «Nuevo» si en el periodo de comparación no hubo venta; raya si no hay con qué comparar. */
export function RowGrowth({ now, prev, basis }: { now: number; prev: number | null; basis: string }) {
  const g = growth(now, prev);
  const fresh = !g && prev !== null && prev <= 0 && now > 0;
  return (
    <span className="num whitespace-nowrap text-right text-[11px]" style={{ color: g ? (g.up ? C.up : C.down) : fresh ? C.line : C.dim }} title={basis} data-testid="mapa-fila-crecimiento">
      {g ? g.text : fresh ? <Tr>Nuevo</Tr> : "—"}
    </span>
  );
}

/**
 * Ventas por país del mercado internacional sobre el globo: un punto por país donde se vende, con su participación.
 * Al elegir un país (en el globo o en la lista) el globo gira y se acerca, el panel muestra sus principales clientes
 * y los demás tableros se filtran por él.
 */
export function SalesMap({ items, intl, grandTotal, usdFrom, basis, from, to, owner, filters, selected, onSelect, loading = false, zones, home, onHome, zone, onZone, top }: {
  items: SalesSlice[]; intl: SalesSummary["intl"]; grandTotal: number; usdFrom: string | null; basis: string;
  /** Ventas por zona (las mismas del tablero «Ventas por zona»): con ellas Colombia se abre por zonas comerciales. */
  zones: SalesSlice[]; home: boolean; onHome: (open: boolean) => void;
  /** La zona elegida la lleva quien usa el mapa, igual que el país; `top` son los clientes que más compran con esa selección. */
  zone: string | null; onZone: (key: string | null) => void; top: SalesGroup[];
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
  // «Ventas del periodo» va con todos sus dígitos, sin centavos: es donde se mira el valor exacto.
  const exact = inUsd ? formatFullUsd : (v: number) => formatCurrency(Math.round(v));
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

  // Los clientes cargados llevan anotado de qué país y selección son: mientras llegan los nuevos se muestra «Cargando».
  const [loaded, setLoaded] = useState<{ key: string; rows: SalesCountryCustomer[] } | null>(null);
  const [, start] = useTransition();
  const pick = (key: string | null) => onSelect(key);
  // Al cambiar el país elegido (aquí o quitando el filtro arriba) se cargan sus clientes con la selección de los demás tableros.
  const filtersKey = JSON.stringify({ ...filters, countries: [], customers: [] });
  const rowsKey = `${selected}|${from}|${to}|${owner}|${filtersKey}`;
  const rows = loaded?.key === rowsKey ? loaded.rows : "loading";
  useEffect(() => {
    if (!selected) return;
    let alive = true;
    start(async () => {
      const data = await loadSalesCountry(selected, from, to, owner, filters).catch(() => []);
      if (alive) setLoaded({ key: rowsKey, rows: data });
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- los filtros entran por su texto
  }, [selected, from, to, owner, filtersKey]);
  const current = selected ? points.find((c) => c.key === selected) ?? null : null;

  // Mercado nacional: las zonas que no son «Exterior». Cada zona se pinta con los departamentos que le asigna el CRM;
  // si SAP trae como zona el nombre de un departamento (p. ej. Arauca), ese departamento va solo.
  const [places, setPlaces] = useState<{ zone: string; department: string }[]>([]);
  useEffect(() => {
    let alive = true;
    loadZoneDepartments().then((rows) => { if (alive) setPlaces(rows); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const national = useMemo(() => zones.filter((z) => placeKey(z.key) !== "exterior").map((z) => ({ ...z, amount: Number(z.amount) })), [zones]);
  const nationalTotal = national.reduce((n, z) => n + Math.max(0, z.amount), 0);
  // Base de la participación de Colombia: toda la venta, nacional y exterior (el tablero de zonas no se filtra por zona).
  const allZones = zones.reduce((n, z) => n + Math.max(0, Number(z.amount)), 0);
  const nationalPrev = national.every((z) => z.prev !== null) ? national.reduce((n, z) => n + Number(z.prev), 0) : null;
  const nationalMax = Math.max(1, ...national.map((z) => z.amount));
  const regions = useMemo<GlobeRegion[]>(() => {
    const sold = new Set(national.map((z) => placeKey(z.key)));
    const ofDept = (p: { zone: string; department: string }) => (sold.has(placeKey(p.department)) ? placeKey(p.department) : placeKey(p.zone));
    const withSales = national.map((z) => ({
      key: z.key, value: Math.max(0, z.amount), share: pct(z.amount, nationalTotal),
      departments: places.filter((p) => ofDept(p) === placeKey(z.key)).map((p) => p.department),
    }));
    // Zonas sin venta en el periodo: se pintan igual, apagadas, para que el país se vea completo.
    const empty = [...new Set(places.filter((p) => !sold.has(ofDept(p))).map((p) => p.zone))].map((name) => ({
      key: name, value: 0, share: "", departments: places.filter((p) => p.zone === name && !sold.has(ofDept(p))).map((p) => p.department),
    }));
    return [...withSales, ...empty];
  }, [national, nationalTotal, places]);
  const currentZone = home && zone ? national.find((z) => z.key === zone) ?? null : null;
  const zoneGrowth = currentZone ? growth(currentZone.amount, currentZone.prev === null ? null : Number(currentZone.prev)) : null;
  const nationalGrowth = growth(nationalTotal, nationalPrev);
  const globeHome = national.length > 0 ? {
    share: pct(nationalTotal, allZones), active: home, regions, selected: currentZone?.key ?? null,
    onEnter: () => onHome(true), onSelect: onZone,
  } : undefined;
  const label = "text-[10px] uppercase tracking-[0.18em]";
  // Con un país o una zona elegidos, en pantallas anchas el globo queda en el centro y las cifras en dos fichas a
  // los lados: a la izquierda la venta y los clientes, a la derecha la tendencia y las familias. En pantallas
  // angostas todo sigue como antes (la ficha de la derecha no se muestra).
  const place = home ? (currentZone ? { zone: currentZone.key } : null) : current ? { country: current.key } : null;
  const focus = place !== null;
  const placeKeyNow = place ? `${place.country ?? ""}/${place.zone ?? ""}|${from}|${to}|${owner}|${JSON.stringify({ ...filters, countries: [], customers: [], zones: place.zone ? [] : filters.zones })}` : null;
  const [profile, setProfile] = useState<{ key: string; data: SalesPlaceProfile } | null>(null);
  useEffect(() => {
    if (!place || !placeKeyNow) return;
    let alive = true;
    start(async () => {
      const data = await loadSalesPlace(place, from, to, owner, filters).catch(() => ({ families: [], months: [] }));
      if (alive) setProfile({ key: placeKeyNow, data });
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- el lugar y los filtros entran por su texto
  }, [placeKeyNow]);
  const profileNow = profile && profile.key === placeKeyNow ? profile.data : null;
  // La participación de cada cliente se calcula en la misma moneda en que se muestra su venta: con dólares a la
  // vista, dividir los pesos daba otro porcentaje (cada factura lleva su propia TRM) que el del tablero de clientes.
  const rowsUsd = inUsd && rows !== "loading" && rows.length > 0 && rows.every((r) => r.usd !== null && r.usd !== undefined);
  const globePoints = useMemo(() => points.map((c) => ({ key: c.key, norm: c.norm, rank: c.rank, value: c.value, share: pct(c.value, total), lon: c.lon, lat: c.lat, span: c.span })), [points, total]);

  // «Reiniciar»: lo mismo que «Volver a América» o soltar el país, más el acercamiento hecho a mano.
  const [restarts, setRestarts] = useState(0);
  const canRestart = Boolean(current || home);
  const restart = () => {
    setRestarts((n) => n + 1);
    if (home) onHome(false);
    else onSelect(null);
  };
  return (
    <div className={`mapa-hud relative grid gap-x-5 gap-y-3 overflow-hidden rounded-2xl p-5 shadow-lg lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] ${focus ? "mapa-foco xl:grid-cols-[22rem_minmax(0,1fr)_22rem] xl:items-start" : ""}`}
      style={{ background: "radial-gradient(120% 90% at 30% 20%, #0f2a42 0%, #081420 55%, #04090f 100%)", color: "#d5e3ed" }}>
      {loading && <span className="mapa-cargando absolute inset-x-0 top-0 h-[2px]" aria-hidden />}
      <div className={`pointer-events-none relative z-10 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 lg:col-span-2 ${focus ? "xl:col-span-3" : ""}`}>
        <h3 className="text-base font-medium" style={{ color: C.text }}>{home ? <Tr>Ventas facturadas por zona</Tr> : <Tr>Ventas facturadas por país</Tr>}</h3>
        <span className="flex items-center gap-3">
          {/* Vuelve al inicio del mapa de una vez: sin país ni zona, fuera de Colombia y con el globo en su vista general. */}
          {canRestart && (
            <button type="button" onClick={restart} title={t("Volver al inicio del mapa")} data-testid="mapa-reiniciar"
              className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] tracking-wide transition-colors hover:bg-[rgba(127,208,255,0.16)] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#7fd0ff]"
              style={{ color: C.text, borderColor: "rgba(127,208,255,.35)", background: "rgba(127,208,255,.07)" }}>
              <RotateCcw size={12} aria-hidden /> <Tr>Reiniciar</Tr>
            </button>
          )}
          <span className="text-[10px] uppercase tracking-[0.18em]" style={{ color: home ? C.home : C.line }}>{home ? <Tr>Mercado nacional</Tr> : <Tr>Mercado internacional</Tr>}</span>
        </span>
      </div>
      {/* En pantallas anchas el globo llena todo el panel (va detrás, a todo el ancho) y este hueco le guarda el sitio:
          a la izquierda en la vista general y en el centro, entre las dos fichas, cuando hay un país o una zona elegidos. */}
      <div className={`grid min-w-0 xl:h-[36rem] ${focus ? "xl:order-2" : ""}`}>
        <SalesGlobe points={globePoints} total={total} selected={selected} onSelect={pick} home={globeHome} focus={focus} restart={restarts} />
      </div>

      {/* En pantallas anchas las cifras van siempre en una ficha de vidrio: al acercar el globo, lo que pasa por detrás
          queda desenfocado y las cifras se siguen leyendo. */}
      <div className={`mapa-ficha relative z-10 min-w-0 px-1 pt-1 ${home ? "mapa-ficha-oliva" : ""} ${focus ? "xl:order-1" : "mapa-ficha-general"}`} data-testid={focus ? "mapa-ficha-cifras" : "mapa-ficha-general"}>
        {home ? (
          <>
            <button type="button" onClick={() => (currentZone ? onZone(null) : onHome(false))} className="inline-flex items-center gap-1 rounded text-xs tracking-wide hover:underline focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#7fd0ff]" style={{ color: C.glow }}>
              <ChevronLeft size={14} aria-hidden /> {currentZone ? <Tr>Volver a las zonas</Tr> : <Tr>Volver a América</Tr>}
            </button>
            {!currentZone ? (
              <>
                <p className={`mt-3 ${label}`} style={{ color: C.home }}><Tr>Ventas del periodo</Tr></p>
                <p className="num mt-1 text-4xl font-light" style={{ color: C.text }} data-testid="mapa-total-nacional">{formatCurrency(Math.round(nationalTotal))}</p>
                <dl className="my-4 flex flex-wrap gap-x-7 gap-y-2 border-b pb-4" style={{ borderColor: "rgba(197,213,154,.2)" }}>
                  {[[String(national.length), t(national.length === 1 ? "Zona" : "Zonas")], [pct(nationalTotal, allZones) || "—", t("De la venta del periodo")]].map(([v, l]) => (
                    <div key={l}><dd className="num text-xl" style={{ color: C.text }}>{v}</dd><dt className="text-[10px] uppercase tracking-[0.14em]" style={{ color: C.soft }}>{l}</dt></div>
                  ))}
                  {nationalGrowth && (
                    <div title={basis}><dd className="num text-xl" style={{ color: nationalGrowth.up ? C.up : C.down }}>{nationalGrowth.text}</dd>
                      <dt className="text-[10px] uppercase tracking-[0.14em]" style={{ color: C.soft }}><Tr>Crecimiento</Tr></dt></div>
                  )}
                </dl>
                <ul aria-label={t("Ventas facturadas por zona")} className="max-h-[26rem] overflow-y-auto pr-1">
                  {national.map((z, i) => (
                    <li key={z.key}>
                      <button type="button" onClick={() => onZone(z.key)} data-testid="mapa-zona"
                        className="grid w-full grid-cols-[1.4rem_minmax(0,1fr)_auto_2.6rem_3.1rem] items-center sm:grid-cols-[1.4rem_minmax(0,11rem)_minmax(1rem,1fr)_auto_2.6rem_3.1rem] gap-2.5 rounded-md border-b px-1 py-1.5 text-left text-[13px] hover:bg-white/5 focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#7fd0ff]"
                        style={{ borderColor: "rgba(197,213,154,.1)" }} title={formatCurrency(z.amount)}>
                        <span className="num text-[10px] opacity-70" style={{ color: C.home }}>{String(i + 1).padStart(2, "0")}</span>
                        <span className="truncate" style={{ color: "#d5e3ed" }}>{properName(z.key)}</span>
                        <span className="hidden h-[3px] rounded-full sm:block" style={{ background: "rgba(197,213,154,.14)" }} aria-hidden>
                          <span className="chart-crece-x block h-full rounded-full" style={{ width: `${Math.max(2, (Math.max(0, z.amount) / nationalMax) * 100)}%`, background: "linear-gradient(90deg,#7d8c4a,#c5d59a)", "--i": i } as React.CSSProperties} />
                        </span>
                        <span className="num whitespace-nowrap text-right" style={{ color: "#d5e3ed" }}>{formatCompactCurrency(z.amount)}</span>
                        <span className="num whitespace-nowrap text-right font-semibold" style={{ color: C.text }}>{pct(z.amount, nationalTotal)}</span>
                        <RowGrowth now={z.amount} prev={z.prev === null || z.prev === undefined ? null : Number(z.prev)} basis={basis} />
                      </button>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-[11px] leading-relaxed" style={{ color: C.dim }}>
                  <Tr>Cada zona se pinta más intensa cuanto más pesa en la venta nacional; el porcentaje es su participación en ella. Elige una zona para ver sus principales clientes.</Tr>{" "}
                  <Tr>En constructores la zona es la de la ciudad de entrega, así que un mismo cliente puede vender en varias zonas.</Tr>
                </p>
              </>
            ) : (
              <>
                <div className="mt-3 rounded-xl border p-4 xl:border-0! xl:bg-transparent! xl:p-0!" style={{ background: "rgba(197,213,154,.07)", borderColor: "rgba(197,213,154,.26)" }} aria-live="polite">
                  <p className={label} style={{ color: C.home }}><Tr>Zona seleccionada</Tr></p>
                  <h4 className="text-2xl" style={{ color: C.text }}>{properName(currentZone.key)}</h4>
                  <dl className="mt-3 flex flex-wrap gap-x-7 gap-y-2">
                    <div className="xl:w-full"><dd className="num text-xl xl:text-[2.1rem] xl:font-light xl:leading-tight" style={{ color: C.text }}>{formatCurrency(Math.round(currentZone.amount))}</dd><dt className="text-[10px] uppercase tracking-[0.14em]" style={{ color: C.soft }}><Tr>Ventas del periodo</Tr></dt></div>
                    <div><dd className="num text-xl" style={{ color: C.text }} data-testid="mapa-zona-participacion">{pct(currentZone.amount, nationalTotal)}</dd><dt className="text-[10px] uppercase tracking-[0.14em]" style={{ color: C.soft }}><Tr>De la venta nacional</Tr></dt></div>
                    <div><dd className="num text-xl" style={{ color: C.text }}>{currentZone.customers}</dd><dt className="text-[10px] uppercase tracking-[0.14em]" style={{ color: C.soft }}>{t(currentZone.customers === 1 ? "Cliente" : "Clientes")}</dt></div>
                    {zoneGrowth && <div title={basis}><dd className="num text-xl" style={{ color: zoneGrowth.up ? C.up : C.down }}>{zoneGrowth.text}</dd><dt className="text-[10px] uppercase tracking-[0.14em]" style={{ color: C.soft }}><Tr>Crecimiento</Tr></dt></div>}
                  </dl>
                </div>
                <p className={`mt-5 ${label}`} style={{ color: C.home }}><Tr>Principales clientes</Tr></p>
                {loading ? <p className="py-3 text-xs" style={{ color: C.dim }}><Tr>Cargando…</Tr></p> : (
                  <ul aria-label={`${t("Principales clientes")} · ${currentZone.key}`} className="max-h-[22rem] overflow-y-auto pr-1">
                    {top.length === 0 && <li className="py-3 text-xs" style={{ color: C.dim }}><Tr>Sin ventas en el periodo.</Tr></li>}
                    {top.slice(0, 15).map((r, i) => (
                      <li key={r.key} className="grid grid-cols-[1.4rem_minmax(0,1fr)_auto_2.6rem_3.1rem] items-baseline gap-2 border-b px-1 py-2 text-xs" style={{ borderColor: "rgba(197,213,154,.1)" }} data-testid="mapa-zona-cliente">
                        <span className="num text-[10px] opacity-70" style={{ color: C.home }}>{String(i + 1).padStart(2, "0")}</span>
                        <span className="truncate" style={{ color: "#d5e3ed" }} title={properName(r.name)}>{properName(r.name)}{r.branches > 1 && <span className="ml-2 text-[11px]" style={{ color: C.dim }}>{r.branches} {t("sucursales")}</span>}</span>
                        <span className="num whitespace-nowrap text-right" style={{ color: "#d5e3ed" }} title={formatCurrency(r.amount)}>{formatCompactCurrency(r.amount)}</span>
                        <span className="num whitespace-nowrap text-right font-semibold" style={{ color: C.text }}>{pct(r.amount, currentZone.amount)}</span>
                        <RowGrowth now={r.amount} prev={r.prev} basis={basis} />
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </>
        ) : !current ? (
          <>
            <p className="text-[10px] uppercase tracking-[0.18em]" style={{ color: C.line }}><Tr>Ventas del periodo</Tr></p>
            <p className="num mt-1 text-4xl font-light" style={{ color: C.text }} data-testid="mapa-total">{exact(marketValue)}</p>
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
            {globeHome && (
              <button type="button" onClick={() => onHome(true)} data-testid="mapa-colombia"
                className="mb-3 grid w-full grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-3 rounded-xl border px-3 py-2.5 text-left text-[13px] hover:bg-white/5 focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#c5d59a]"
                style={{ background: "rgba(197,213,154,.07)", borderColor: "rgba(197,213,154,.3)" }} title={formatCurrency(nationalTotal)}>
                <span className="min-w-0">
                  <span className="block truncate font-medium" style={{ color: C.text }}>Colombia</span>
                  <span className="block text-[10px] uppercase tracking-[0.14em]" style={{ color: C.home }}><Tr>Ver por zonas</Tr></span>
                </span>
                <span className="num whitespace-nowrap text-right" style={{ color: "#d5e3ed" }}>{formatCompactCurrency(nationalTotal)}</span>
                <span className="text-right">
                  <span className="num block font-semibold" style={{ color: C.text }}>{pct(nationalTotal, allZones)}</span>
                  <span className="block text-[9px] uppercase tracking-[0.12em]" style={{ color: C.soft }}><Tr>de la venta</Tr></span>
                </span>
                <ChevronRight size={15} aria-hidden style={{ color: C.home }} />
              </button>
            )}
            <ul aria-label={t("Ventas facturadas por país")} className="max-h-[26rem] overflow-y-auto pr-1">
              {points.map((c) => (
                <li key={c.key}>
                  <button type="button" onClick={() => pick(c.key)}
                    className="grid w-full grid-cols-[1.4rem_minmax(0,1fr)_auto_2.6rem_3.1rem] items-center gap-2.5 rounded-md border-b px-1 py-1.5 text-left text-[13px] hover:bg-white/5 focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#7fd0ff] sm:grid-cols-[1.4rem_minmax(0,9rem)_minmax(1rem,1fr)_auto_2.6rem_3.1rem]"
                    style={{ borderColor: "rgba(111,180,224,.08)" }} title={formatCurrency(c.amount)} aria-pressed={selected === c.key} data-testid="mapa-pais">
                    <span className="num text-[10px] opacity-70" style={{ color: C.line }}>{String(c.rank + 1).padStart(2, "0")}</span>
                    <span className="truncate" style={{ color: "#d5e3ed" }}>{c.key}</span>
                    <span className="hidden h-[3px] rounded-full sm:block" style={{ background: "rgba(111,180,224,.12)" }} aria-hidden>
                      <span className="chart-crece-x block h-full rounded-full" style={{ width: `${Math.max(2, (Math.max(0, c.value) / max) * 100)}%`, background: "linear-gradient(90deg,#3f86b4,#7fd0ff)", "--i": c.rank } as React.CSSProperties} />
                    </span>
                    <span className="num whitespace-nowrap text-right" style={{ color: "#d5e3ed" }}>{money(c.value)}</span>
                    <span className="num whitespace-nowrap text-right font-semibold" style={{ color: C.text }}>{pct(c.value, total)}</span>
                    {/* Crecimiento frente al periodo de comparación; sin base (país nuevo o sin venta antes), una raya. */}
                    <span className="contents" data-testid="mapa-pais-crecimiento"><RowGrowth now={c.growthNow} prev={c.growthPrev} basis={basis} /></span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[11px] leading-relaxed" style={{ color: C.dim }}>
              <Tr>Cada punto es un país donde vendemos; su tamaño y el porcentaje son su participación en la venta internacional.</Tr>{" "}
              <Tr>El último porcentaje de cada país es su crecimiento frente al periodo de comparación.</Tr>{" "}
              <Tr>Arrastra el globo para girarlo y usa la rueda del mouse, o pellizca, para acercarte; elige un país para ver sus principales clientes.</Tr>
              {globeHome && <>{" "}<Tr>Colombia, en verde, es el mercado nacional: su porcentaje es sobre toda la venta; tócala para verla por zonas.</Tr></>}
            </p>
          </>
        ) : (
          <>
            <button type="button" onClick={() => pick(null)} className="inline-flex items-center gap-1 rounded text-xs tracking-wide hover:underline focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#7fd0ff]" style={{ color: C.glow }}>
              <ChevronLeft size={14} aria-hidden /> <Tr>Volver a América</Tr>
            </button>
            <div className="mt-3 rounded-xl border p-4 xl:border-0! xl:bg-transparent! xl:p-0!" style={{ background: "rgba(111,180,224,.07)", borderColor: "rgba(111,180,224,.22)" }} aria-live="polite">
              <p className="text-[10px] uppercase tracking-[0.18em]" style={{ color: C.line }}><Tr>País seleccionado</Tr></p>
              <h4 className="text-2xl" style={{ color: C.text }}>{current.key}</h4>
              <dl className="mt-3 flex flex-wrap gap-x-7 gap-y-2">
                <div className="xl:w-full"><dd className="num text-xl xl:text-[2.1rem] xl:font-light xl:leading-tight" style={{ color: C.text }} title={formatCurrency(current.amount)} data-testid="mapa-pais-venta">{exact(current.value)}</dd><dt className="text-[10px] uppercase tracking-[0.14em]" style={{ color: C.soft }}><Tr>Ventas del periodo</Tr></dt>
                  {inUsd && <dd className="num text-[11px] xl:text-xs" style={{ color: C.dim }}>{formatCompactCurrency(current.amount)} COP</dd>}</div>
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
                  <li key={r.key} className="grid grid-cols-[1.4rem_minmax(0,1fr)_auto_2.6rem_3.1rem] items-baseline gap-2 border-b px-1 py-2 text-xs" style={{ borderColor: "rgba(111,180,224,.08)" }} data-testid="mapa-pais-cliente">
                    <span className="num text-[10px] opacity-70" style={{ color: C.line }}>{String(i + 1).padStart(2, "0")}</span>
                    <span className="truncate" style={{ color: "#d5e3ed" }} title={properName(groupName(r.names ?? []) || r.key)}>{properName(groupName(r.names ?? []) || r.key)}{r.branches > 1 && <span className="ml-2 text-[11px]" style={{ color: C.dim }}>{r.branches} {t("sucursales")}</span>}</span>
                    <span className="num whitespace-nowrap text-right" style={{ color: "#d5e3ed" }} title={formatCurrency(r.amount)}>{inUsd && r.usd !== null ? formatCompactUsd(r.usd) : formatCompactCurrency(r.amount)}</span>
                    <span className="num whitespace-nowrap text-right font-semibold" style={{ color: C.text }}>{rowsUsd ? pct(Number(r.usd), current.value) : pct(r.amount, current.amount)}</span>
                    {(() => { const b = basisOf(inUsd, r.amount, r.usd, r.prev, r.prev_usd); return <RowGrowth now={b.now} prev={b.prev} basis={basis} />; })()}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
      {focus && (
        <aside className={`mapa-ficha relative z-10 hidden min-w-0 xl:order-3 xl:block ${home ? "mapa-ficha-oliva" : ""}`} data-testid="mapa-ficha-tendencia"
          aria-label={`${t("Tendencia y familias")} · ${place?.country ?? place?.zone ?? ""}`}>
          <PlaceProfile data={profileNow} usd={!home && inUsd} olive={home} basis={basis} />
        </aside>
      )}
    </div>
  );
}

/** Ficha derecha del mapa: venta de los últimos 12 meses frente al año anterior y ranking de familias del periodo. */
function PlaceProfile({ data, usd, olive, basis }: { data: SalesPlaceProfile | null; usd: boolean; olive: boolean; basis: string }) {
  const t = useT();
  const locale = useLocale();
  const tone = olive ? C.home : C.glow;
  const money = usd ? formatCompactUsd : formatCompactCurrency;
  const label = "text-[10px] uppercase tracking-[0.18em]";
  if (!data) return <p className="py-3 text-xs" style={{ color: C.dim }}><Tr>Cargando…</Tr></p>;
  // La tendencia va en dólares solo si cada mes con venta tiene TRM (en estos 12 meses y en los del año anterior); si no, en pesos.
  const trendUsd = usd && data.months.every((m) => (m.amount <= 0 || m.usd > 0) && (m.prev <= 0 || m.prev_usd > 0));
  const trendMoney = trendUsd ? formatCompactUsd : formatCompactCurrency;
  const months = data.months.map((m) => ({ month: m.month, now: trendUsd ? m.usd : m.amount, prev: trendUsd ? m.prev_usd : m.prev }));
  const sumNow = months.reduce((n, m) => n + m.now, 0), sumPrev = months.reduce((n, m) => n + m.prev, 0);
  const g = growth(sumNow, sumPrev);
  const top = Math.max(1, ...months.map((m) => Math.max(m.now, m.prev)));
  const W = 240, H = 96, x = (i: number) => (months.length > 1 ? (i / (months.length - 1)) * W : W / 2), y = (v: number) => H - 6 - (Math.max(0, v) / top) * (H - 14);
  const path = (pick: (m: (typeof months)[number]) => number) => months.map((m, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(pick(m)).toFixed(1)}`).join(" ");
  const monthName = (key: string, long = false) => new Intl.DateTimeFormat(locale === "en" ? "en-US" : "es-CO", { month: long ? "long" : "short", year: long ? "numeric" : undefined, timeZone: "UTC" }).format(new Date(`${key}-01T00:00:00Z`)).replace(".", "");
  const families = data.families.map((f) => ({ key: f.key, value: usd ? Number(f.usd ?? 0) : f.amount, ...basisOf(usd, f.amount, f.usd, f.prev, f.prev_usd) })).filter((f) => f.value > 0).sort((a, b) => b.value - a.value);
  const famTotal = families.reduce((n, f) => n + f.value, 0), famMax = Math.max(1, ...families.map((f) => f.value));
  const line = olive ? "rgba(197,213,154,.1)" : "rgba(111,180,224,.08)";
  return (
    <>
      <div className="flex items-baseline justify-between gap-3">
        <p className={label} style={{ color: tone }}><Tr>Tendencia</Tr></p>
        <p className="text-[11px]" style={{ color: C.dim }}><Tr>Últimos 12 meses</Tr></p>
      </div>
      <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
        <span className="num text-2xl font-light" style={{ color: C.text }} data-testid="mapa-tendencia-total">{trendMoney(sumNow)}</span>
        {g && <span className="num text-sm" style={{ color: g.up ? C.up : C.down }}>{g.text}</span>}
        {g && <span className="text-[11px]" style={{ color: C.dim }}><Tr>frente a los 12 meses anteriores</Tr></span>}
        {usd && !trendUsd && <span className="text-[11px]" style={{ color: C.dim }} data-testid="mapa-tendencia-cop"><Tr>En pesos: falta TRM en algún mes.</Tr></span>}
      </p>
      {sumNow <= 0 && sumPrev <= 0 ? <p className="py-3 text-xs" style={{ color: C.dim }}><Tr>Sin ventas en los últimos 12 meses.</Tr></p> : (
        <>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="mt-2 block h-32 w-full overflow-visible" role="img"
            aria-label={`${t("Venta mes a mes de los últimos 12 meses frente al año anterior")}: ${trendMoney(sumNow)}${g ? `, ${g.text}` : ""}`}>
            <defs><linearGradient id={`mapa-tend-${olive ? "o" : "a"}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={tone} stopOpacity="0.32" /><stop offset="1" stopColor={tone} stopOpacity="0" /></linearGradient></defs>
            <line x1="0" x2={W} y1={H - 6} y2={H - 6} stroke={C.soft} strokeOpacity="0.25" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            <path d={path((m) => m.prev)} fill="none" stroke={C.soft} strokeOpacity="0.7" strokeWidth="1.2" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
            <path d={`${path((m) => m.now)} L${W},${H - 6} L0,${H - 6} Z`} fill={`url(#mapa-tend-${olive ? "o" : "a"})`} />
            <path d={path((m) => m.now)} fill="none" stroke={tone} strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            {/* Una franja por mes: al pasar el cursor dice el mes y sus dos valores. */}
            {months.map((m, i) => (
              <rect key={m.month} x={x(i) - W / months.length / 2} y="0" width={W / months.length} height={H} fill="transparent" data-testid="mapa-tendencia-mes">
                <title>{`${monthName(m.month, true)}: ${trendMoney(m.now)} · ${t("Año anterior")}: ${trendMoney(m.prev)}`}</title>
              </rect>
            ))}
          </svg>
          <div className="mt-1 flex justify-between text-[11px]" style={{ color: C.dim }} aria-hidden>
            {[0, Math.floor((months.length - 1) / 2), months.length - 1].filter((i, n, all) => i >= 0 && all.indexOf(i) === n).map((i) => <span key={i}>{monthName(months[i].month)}</span>)}
          </div>
          <p className="mt-1.5 flex flex-wrap gap-x-4 text-[11px]" style={{ color: C.soft }}>
            <span><span className="mr-1.5 inline-block w-4 border-t-2 align-middle" style={{ borderColor: tone }} aria-hidden /><Tr>Últimos 12 meses</Tr></span>
            <span><span className="mr-1.5 inline-block w-4 border-t border-dashed align-middle" style={{ borderColor: C.soft }} aria-hidden /><Tr>Año anterior</Tr></span>
          </p>
        </>
      )}
      <p className={`mt-5 ${label}`} style={{ color: tone }}><Tr>Familias de productos</Tr></p>
      <ul aria-label={t("Familias de productos")}>
        {families.length === 0 && <li className="py-3 text-xs" style={{ color: C.dim }}><Tr>Sin ventas en el periodo.</Tr></li>}
        {families.slice(0, 7).map((f, i) => (
          <li key={f.key} className="relative grid grid-cols-[1.4rem_minmax(0,1fr)_auto_2.6rem_3.1rem] items-baseline gap-2 border-b px-1 pb-2.5 pt-2 text-xs" style={{ borderColor: line }} data-testid="mapa-familia">
            <span className="num text-[10px] opacity-70" style={{ color: tone }}>{String(i + 1).padStart(2, "0")}</span>
            <span className="truncate" style={{ color: "#d5e3ed" }} title={properName(f.key)}>{properName(f.key)}</span>
            <span className="num whitespace-nowrap text-right" style={{ color: "#d5e3ed" }}>{money(f.value)}</span>
            <span className="num whitespace-nowrap text-right font-semibold" style={{ color: C.text }}>{pct(f.value, famTotal)}</span>
            <RowGrowth now={f.now} prev={f.prev} basis={basis} />
            <span className="chart-crece-x absolute bottom-[3px] left-[2.3rem] h-[2px] rounded-full" style={{ width: `calc(${Math.max(2, (f.value / famMax) * 100)}% - 2.6rem)`, background: tone, "--i": i } as React.CSSProperties} aria-hidden />
          </li>
        ))}
      </ul>
    </>
  );
}
