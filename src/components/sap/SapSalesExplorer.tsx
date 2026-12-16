"use client";

import { properName } from "@/lib/sap/proper-name";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import { AlVer } from "@/components/dashboard/AlVer";
import { ColumnChart } from "@/components/dashboard/Charts";
import { Tr } from "@/components/ui/Tr";
import { Fmt } from "@/components/ui/Fmt";
import { useLocale, useT } from "@/lib/i18n/client";
import { formatDate, formatMonth, formatNumber, todayISO } from "@/lib/format";
import { MoneyProvider, moneyOf, useCurrency, useMoney, type Currency } from "@/lib/sap/currency";
import { loadCustomerHealth, loadSalesSummaryChecked, type CustomerHealth as Health, type SalesFilters, type SalesMarket, type SalesSlice, type SalesSummary } from "@/lib/sap/sales";
import { NO_FILTERS } from "@/lib/sap/filters";
import { SalesByFamily, SalesByGroup, SalesBySeller, groupLabel } from "./SapSalesBreakdowns";
import { SalesMap } from "./SalesMap";
import { SalesMapCard } from "./SalesMapCard";
import { CustomerHealth } from "./CustomerHealth";
import { groupName } from "@/lib/sap/group-name";

export { groupName };
import { Growth, SapSalesTop, type SalesGroup } from "./SapSalesTop";
import { Acumulado, Cuenta, Ficha } from "@/components/sala/Telemetria";

/** Tonos de los canales, en orden fijo y de un solo color (el hielo del mapa), del más claro al más profundo: el mismo
 *  canal conserva su tono en los anillos y en la lista. */
const RING_COLORS = ["#e3f3ff", "#9fd2f2", "#6fb4e0", "#4a8fbd", "#356a90"];

/**
 * Anillos concéntricos: uno por canal (los cinco de mayor venta), lleno según su participación en la venta. Cada
 * anillo se toca para filtrar, igual que su fila en la lista de abajo, que es la que se lee con teclado.
 */
function ChannelRings({ items, picked, onToggle }: { items: SalesSlice[]; picked: string[]; onToggle: (key: string) => void }) {
  const t = useT();
  const money = useMoney();
  const rings = items.filter((i) => Number(i.amount) > 0).slice(0, RING_COLORS.length);
  const total = items.reduce((n, i) => n + Math.max(0, Number(i.amount)), 0);
  if (!rings.length || !(total > 0)) return null;
  const lead = picked.length === 1 ? rings.find((r) => r.key === picked[0]) ?? rings[0] : rings[0];
  return (
    <svg className="sala-anillos mb-3" viewBox="0 0 200 200" aria-hidden="true" data-testid="anillos-canal">
      {rings.map((r, i) => {
        const radius = 90 - i * 15, length = 2 * Math.PI * radius, part = Math.max(0, Number(r.amount)) / total;
        const dim = picked.length > 0 && !picked.includes(r.key);
        return (
          <g key={r.key} transform="rotate(-90 100 100)" opacity={dim ? 0.3 : 1}>
            <circle className="pista" cx="100" cy="100" r={radius} strokeWidth="9" />
            <circle className="anillo" cx="100" cy="100" r={radius} strokeWidth="9" stroke={RING_COLORS[i]} strokeDasharray={`${(part * length).toFixed(1)} ${length.toFixed(1)}`}
              onClick={() => onToggle(r.key)}><title>{`${properName(r.key)}: ${money.full(Number(r.amount))}`}</title></circle>
          </g>
        );
      })}
      <text x="100" y="98" textAnchor="middle" fontSize="24" fontWeight="300" className="num">{Math.round((Math.max(0, Number(lead.amount)) / total) * 100)} %</text>
      <text x="100" y="116" textAnchor="middle" fontSize="9.5" opacity="0.7">{lead.key.length > 24 ? `${properName(lead.key).slice(0, 23)}…` : properName(lead.key)}</text>
      <text x="100" y="129" textAnchor="middle" fontSize="8" opacity="0.5">{t("de la venta")}</text>
    </svg>
  );
}

/** Quién desplaza la página alrededor de un elemento: el contenedor con barra propia más cercano, o la ventana. */
function scroller(el: Element): Element | Window {
  for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if ((o === "auto" || o === "scroll") && p.scrollHeight > p.clientHeight + 1) return p;
  }
  return window;
}

/**
 * Cuánto tapan las barras fijas de la app arriba y abajo (la cabecera; en el celular, también la barra de navegación):
 * lo que queda entre las dos es el espacio realmente visible.
 */
function fixedBars(): { top: number; bottom: number } {
  const edge = (y: number) => {
    for (const hit of document.elementsFromPoint(window.innerWidth / 2, y)) {
      for (let el: Element | null = hit; el && el !== document.body; el = el.parentElement) {
        const pos = getComputedStyle(el).position;
        if (pos === "fixed" || pos === "sticky") return el.getBoundingClientRect();
      }
    }
    return null;
  };
  const head = edge(2), foot = edge(window.innerHeight - 2);
  return {
    top: head && head.top <= 2 && head.height < window.innerHeight / 2 ? head.bottom : 0,
    bottom: foot && foot.bottom >= window.innerHeight - 2 && foot.height < window.innerHeight / 2 ? window.innerHeight - foot.top : 0,
  };
}

/** Barras que se pueden tocar para filtrar: lo elegido queda marcado y lo demás, atenuado. */
function PickBars({ title, items, picked, onToggle, color, dots, tone }: {
  title: string; items: SalesSlice[]; picked: string[]; onToggle: (key: string) => void; color: string; dots?: string[]; tone?: string;
}) {
  const t = useT();
  const money = useMoney();
  const max = Math.max(1, ...items.map((i) => Number(i.amount)));
  if (!items.length) return <p className="py-6 text-center text-sm text-muted"><Tr>Sin datos en el periodo.</Tr></p>;
  return (
    // Las barras entran creciendo, como los demás gráficos; al filtrar, las que siguen se deslizan a su nuevo valor.
    <AlVer><ul className="space-y-1" aria-label={title}>
      {items.map((item, i) => {
        const on = picked.includes(item.key);
        const dim = picked.length > 0 && !on;
        return (
          <li key={item.key}>
            <button type="button" aria-pressed={on} onClick={() => onToggle(item.key)} title={`${money.full(Number(item.amount))} · ${t(on ? "Toca para quitar el filtro" : "Toca para filtrar")}`}
              className={`grid w-full grid-cols-[minmax(6rem,11rem)_1fr] items-center gap-3 rounded-lg px-1.5 py-1 text-left transition-opacity hover:bg-[color-mix(in_srgb,var(--brand)_6%,transparent)] ${on ? "bg-[color-mix(in_srgb,var(--brand)_10%,transparent)]" : ""} ${dim ? "opacity-45" : ""}`}>
              <span className={`flex min-w-0 items-center gap-2 text-sm ${on ? "font-semibold text-ink" : "font-medium text-ink-2"}`}>
                {dots && <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: dots[i] ?? "var(--pista)" }} aria-hidden />}
                <span className="truncate">{properName(item.key)}</span>
              </span>
              <span className="flex items-center gap-2">
                <span className="chart-crece-x h-[18px] rounded-r-[4px] transition-[width] duration-500 ease-out motion-reduce:transition-none"
                  style={{ width: `${Math.max(Number(item.amount) > 0 ? 1.5 : 0, (Math.max(0, Number(item.amount)) / max) * 82)}%`, background: color, "--i": i } as React.CSSProperties} data-tono={tone} />
                <span className="num whitespace-nowrap text-xs font-semibold text-ink">{money.compact(Number(item.amount))}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul></AlVer>
  );
}

/** Crecimiento en porcentaje, o nada si no hay base para comparar. */
const growthOf = (now: number, prev: number | null) => (prev !== null && prev > 0 ? ((now - prev) / prev) * 100 : null);
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v) >= 10 ? Math.round(Math.abs(v)) : Math.abs(v).toFixed(1).replace(".", ",")}`;

/**
 * El mismo resumen leído en dólares: cada cifra pasa a su valor en dólares (la TRM del día de cada factura) y los
 * tableros se ordenan por él. Sin TRM en el periodo de comparación no hay crecimiento en dólares.
 */
function inUsd(d: SalesSummary, prevOk: boolean): SalesSummary {
  const prev = (v: number | null | undefined) => (prevOk && v !== null && v !== undefined ? Number(v) : null);
  const slices = (items: SalesSlice[]) => items.map((i) => ({ ...i, amount: Number(i.usd ?? 0), prev: prev(i.prev_usd) })).sort((a, b) => b.amount - a.amount);
  return {
    ...d, total: Number(d.total_usd ?? 0), total_prev: prev(d.total_prev_usd), top_total: Number(d.top_total_usd ?? 0),
    by_month: d.by_month.map((m) => ({ ...m, amount: Number(m.usd ?? 0), late: Number(m.late_usd ?? 0) })),
    by_day: d.by_day?.map((x) => ({ ...x, cur: Number(x.usd ?? 0), ref: prevOk ? Number(x.ref_usd ?? 0) : 0 })),
    by_channel: slices(d.by_channel), by_zone: slices(d.by_zone), by_seller: slices(d.by_seller ?? []),
    by_family: slices(d.by_family ?? []), by_group: slices(d.by_group ?? []),
    top: d.top.map((g) => ({ ...g, amount: Number(g.usd ?? 0), prev: prev(g.prev_usd) })).sort((a, b) => b.amount - a.amount),
  };
}

/** Instante en que se tocó un tablero, para sostenerlo en su sitio. */
const stamp = () => performance.now();

/**
 * Ventas reales de SAP con tableros que se filtran entre sí: al tocar un canal, una zona, un cliente, una familia, un
 * subgrupo o segmento, un asesor o un país, todos los demás muestran solo lo de esa selección. Se pueden sumar varias.
 */
export function SapSalesExplorer({ initial, initialHealth = null, from, to, owner, market = null, currency = "COP", canLinkSellers = false, sellerGoals }: {
  initial: SalesSummary; initialHealth?: Health | null; from: string; to: string; owner: string | null; market?: SalesMarket; canLinkSellers?: boolean;
  /** Moneda elegida para el mercado internacional (USD o COP). En los demás mercados todo va en pesos. */
  currency?: Currency;
  /** Cumplimiento de la meta del periodo por usuario del CRM (nombre → avance y ritmo esperado), para el aro de cada asesor. */
  sellerGoals?: { elapsed: number; byUser: Record<string, number> };
}) {
  const t = useT();
  const locale = useLocale();
  const [raw, setData] = useState(initial);
  const [rawHealth, setHealth] = useState(initialHealth);
  // Mercado internacional: las cifras se leen en dólares o en pesos. En dólares hace falta la TRM del día de cada factura.
  const intl = market === "international";
  const picked = useCurrency(currency);
  const usdOk = intl && Number(raw.usd_gaps?.cur ?? 1) === 0;
  const usd = intl && picked === "USD" && usdOk;
  const usdPrev = usd && Number(raw.usd_gaps?.ref ?? 1) === 0;
  const money = useMemo(() => moneyOf(usd, usdPrev), [usd, usdPrev]);
  // Colombia abierta en el mapa: los demás tableros muestran solo el mercado nacional (como al elegir un país), mientras
  // el mapa sigue con el resumen completo, porque sus participaciones son sobre toda la venta. No aplica si la página ya
  // está en un solo mercado ni para quien solo tiene venta nacional (ahí todo es nacional de por sí).
  const [homeData, setHomeData] = useState<SalesSummary | null>(null);
  const [homeOnly] = useState(() => (initial.by_country ?? []).length === 0);
  const data = useMemo(() => homeData ?? (usd ? inUsd(raw, usdPrev) : raw), [homeData, raw, usd, usdPrev]);
  const health = useMemo(() => (usd && rawHealth ? {
    ...rawHealth, groups: rawHealth.groups.map((g) => ({ ...g, amount: Number(g.usd ?? 0) })),
    list: rawHealth.list.map((c) => ({ ...c, amount: Number(c.usd ?? 0) })).sort((a, b) => b.amount - a.amount),
  } : rawHealth), [rawHealth, usd]);
  const [filters, setFilters] = useState<SalesFilters>(NO_FILTERS);
  // Nombre con el que se muestra cada cliente elegido (su clave es el código raíz de SAP).
  const [customerNames, setCustomerNames] = useState<Record<string, string>>({});
  const [loading, start] = useTransition();
  // El tablero que la persona acaba de tocar se queda en el mismo sitio de la pantalla. Al filtrar (o quitar un filtro)
  // los tableros de arriba cambian de alto y, sin esto, la página se corre y se termina viendo otro tablero; se nota
  // sobre todo en el celular, donde van uno debajo del otro.
  const anchor = useRef<{ el: Element; top: number; at: number; frame?: boolean } | null>(null);
  const holdPlace = (e: React.PointerEvent | React.KeyboardEvent) => {
    const el = (e.target as Element).closest("[data-tablero]");
    if (el) anchor.current = { el, top: el.getBoundingClientRect().top, at: stamp() };
  };
  const root = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    // Vale para los cambios que siguen al toque: el filtro que aparece arriba, los datos nuevos que llegan después y
    // los ajustes de alto que terminan un instante más tarde (listas que se vuelven a montar, el panel del globo).
    const settle = () => {
      const a = anchor.current;
      if (!a || !a.el.isConnected || performance.now() - a.at > 6000) return;
      const box = a.el.getBoundingClientRect();
      let goal = a.top;
      if (a.frame) {
        // El tablero del globo se encuadra: centrado si cabe entre las barras de la app; si no, pegado arriba.
        const bars = fixedBars();
        const room = window.innerHeight - bars.top - bars.bottom - 16;
        goal = bars.top + 8 + (box.height <= room ? (room - box.height) / 2 : 0);
      }
      const moved = box.top - goal;
      if (Math.abs(moved) >= 1) scroller(a.el).scrollBy({ top: moved, behavior: "instant" });
    };
    settle();
    const el = root.current;
    if (!el) return;
    const ro = new ResizeObserver(settle);
    ro.observe(el);
    for (const card of el.querySelectorAll("[data-tablero]")) ro.observe(card);
    return () => ro.disconnect();
  });
  // Si la persona desplaza la página por su cuenta, deja de sostenerse el tablero: manda su dedo.
  useEffect(() => {
    const release = () => { anchor.current = null; };
    window.addEventListener("wheel", release, { passive: true });
    window.addEventListener("touchmove", release, { passive: true });
    return () => { window.removeEventListener("wheel", release); window.removeEventListener("touchmove", release); };
  }, []);

  // Quien solo tiene venta nacional entra directo a Colombia.
  const [mapHome, setMapHome] = useState(homeOnly);
  const nationalOn = mapHome && market === null && !homeOnly;
  // Si la consulta falla, la selección vuelve a la anterior y se avisa: nunca quedan a la vista filtros nuevos con
  // las cifras de antes. Una respuesta que llega después de otra selección más reciente se descarta.
  const request = useRef(0);
  const [failed, setFailed] = useState(false);
  const apply = (next: SalesFilters, home?: boolean) => {
    const turn = ++request.current;
    setFilters(next);
    setFailed(false);
    const national = (home ?? mapHome) && market === null && !homeOnly;
    start(async () => {
      // La salud de la base no depende de los meses elegidos: solo se vuelve a pedir si cambió otra selección.
      const sameBase = national === nationalOn && JSON.stringify({ ...next, months: [] }) === JSON.stringify({ ...filters, months: [] });
      const [fresh, freshHome, freshHealth] = await Promise.all([
        loadSalesSummaryChecked(from, to, owner, next, market).catch(() => ({ ok: false, data: null })),
        national ? loadSalesSummaryChecked(from, to, owner, next, "national").catch(() => ({ ok: false, data: null })) : null,
        sameBase ? undefined : loadCustomerHealth(owner, next, national ? "national" : market).catch(() => null),
      ]);
      if (turn !== request.current) return;
      if (!fresh.ok || !fresh.data || (freshHome && (!freshHome.ok || !freshHome.data))) {
        setFilters(filters);
        setMapHome(mapHome);
        setFailed(true);
        return;
      }
      setData(fresh.data);
      setHomeData(national ? freshHome?.data ?? null : null);
      if (freshHealth) setHealth(freshHealth);
    });
  };
  const toggle = (dimension: keyof SalesFilters, key: string) => {
    const current = filters[dimension];
    apply({ ...filters, [dimension]: current.includes(key) ? current.filter((k) => k !== key) : [...current, key] });
  };
  /** El mapa elige un solo país a la vez (o ninguno). */
  // Al elegir un país (o volver), el tablero del globo queda encuadrado en la pantalla: su contenido cambia de alto
  // —de la lista de países al detalle de uno— y, si solo se sostuviera su borde, se terminaría viendo lo que sigue.
  const globeCard = useRef<HTMLElement>(null);
  const pickCountry = (key: string | null) => {
    if (globeCard.current) anchor.current = { el: globeCard.current, top: 0, at: stamp(), frame: true };
    apply({ ...filters, countries: key ? [key] : [] });
  };
  // Colombia por zonas dentro del mismo mapa. Entrar deja los demás tableros en el mercado nacional; elegir una zona
  // los filtra además por ella (como en «Ventas por zona»), y los clientes que más compran pasan a ser los de la zona.
  // Quien solo tiene venta nacional entra directo a Colombia.
  const openHome = (open: boolean) => {
    if (globeCard.current) anchor.current = { el: globeCard.current, top: 0, at: stamp(), frame: true };
    setMapHome(open);
    if ((market === null && !homeOnly) || (open ? filters.countries.length : filters.zones.length)) apply({ ...filters, countries: [], zones: open ? filters.zones : [] }, open);
  };
  const pickZone = (key: string | null) => {
    if (globeCard.current) anchor.current = { el: globeCard.current, top: 0, at: stamp(), frame: true };
    apply({ ...filters, countries: [], zones: key ? [key] : [] });
  };

  const clearAll = () => { if (nationalOn) setMapHome(false); apply(NO_FILTERS, false); };
  const c = data.compare;
  // Contra qué se compara el crecimiento, dicho en una línea.
  const monthName = (iso: string) => new Intl.DateTimeFormat(locale === "en" ? "en" : "es", { month: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
  // Meses anteriores del año contra los que se promedia: «enero a septiembre de 2026» (o solo «enero de 2026»).
  const months = c.from.slice(0, 7) === c.to.slice(0, 7) ? monthName(c.from) : `${monthName(c.from)} ${t("a")} ${monthName(c.to)}`;
  const wholeMonth = c.day_from === 1 && c.day_to >= 31;
  const basis = !c.available ? t(c.mode === "average" ? "Sin meses anteriores en el año para comparar" : "Sin datos del periodo de comparación")
    : c.mode === "average"
      ? wholeMonth ? `${t("Frente al promedio mensual de")} ${months} ${t("de")} ${c.from.slice(0, 4)}`
        : `${t("Frente al promedio de los días")} ${c.day_from} ${t("a")} ${Math.min(c.day_to, 31)} ${t("de")} ${months} ${t("de")} ${c.from.slice(0, 4)}`
      : `${t("Frente al mismo periodo del año anterior")} (${formatDate(c.from, locale)} – ${formatDate(c.to, locale)})`;
  const asGroups = (top: SalesSummary["top"]): SalesGroup[] => top.map((g) => ({
    key: g.key, amount: Number(g.amount), prev: g.prev === null ? null : Number(g.prev), branches: g.branches,
    name: g.crm_name ?? properName(groupName(g.names ?? []) || g.key),
  }));
  const groups = asGroups(data.top);
  // Con el mercado internacional en pesos por elección, el mapa también va en pesos.
  const copOnly = intl && picked === "COP";
  const toggleCustomer = (key: string) => {
    const name = groups.find((g) => g.key === key)?.name;
    if (name) setCustomerNames((prev) => ({ ...prev, [key]: name }));
    toggle("customers", key);
  };
  const DIMENSIONS: (keyof SalesFilters)[] = ["months", "channels", "zones", "customers", "families", "groups", "sellers", "countries"];
  const active = DIMENSIONS.flatMap((dimension) => filters[dimension].map((key) => ({
    dimension, key, label: dimension === "customers" ? customerNames[key] ?? key : dimension === "groups" ? properName(groupLabel(key)) : dimension === "months" ? formatMonth(key, locale) : properName(key),
  })));
  const total = money.big(Number(data.total));
  // Las listas con filas abiertas se vuelven a montar con cada selección: lo abierto era de la selección anterior.
  const topKey = JSON.stringify(filters);
  // El mes en curso todavía no está completo: no entra en el cálculo de la tendencia.
  const partialLast = data.by_month.at(-1)?.month === todayISO().slice(0, 7);
  // La cifra de cada barra va en millones con separador de miles: «5,242» son 5.242 millones de pesos. En dólares, en miles.
  const barLabel = (v: number) => formatNumber(Math.round(v / (usd ? 1e3 : 1e6)));
  const unlinked = (data.by_seller ?? []).filter((s) => !s.user && s.key !== "Sin vendedor");
  // Telemetría de la selección: la venta, su crecimiento, los clientes y la factura promedio.
  const totalNow = Number(data.total), totalPrev = data.total_prev === null ? null : Number(data.total_prev);
  const growth = growthOf(totalNow, totalPrev);
  // Efecto cambiario: el mismo crecimiento medido en dólares y en pesos; la diferencia es la tasa de cambio.
  const prevUsdOk = usdOk && Number(raw.usd_gaps?.ref ?? 1) === 0;
  const growthUsd = prevUsdOk && raw.total_prev_usd !== null && raw.total_prev_usd !== undefined ? growthOf(Number(raw.total_usd ?? 0), Number(raw.total_prev_usd)) : null;
  const growthCop = intl ? growthOf(Number(raw.total), raw.total_prev === null ? null : Number(raw.total_prev)) : null;
  const series = data.by_month.map((m) => Math.max(0, Number(m.amount)));
  const millions = (v: number) => money.big(v).value;
  // Ficha «Ventas facturadas»: cómo se fue acumulando la venta del periodo, día a día, frente a la de su comparación.
  // El periodo se dibuja hasta hoy; la comparación, completa. Sin la serie por día (respuesta guardada de antes) no hay gráfico.
  const cumulative = useMemo(() => {
    const days = data.by_day;
    if (!days?.length) return null;
    const dayMs = 86_400_000, start = Date.parse(`${from}T00:00:00Z`);
    const span = Math.max(Math.round((Date.parse(`${to}T00:00:00Z`) - start) / dayMs) + 1, (days.at(-1)?.d ?? 0) + 1);
    const elapsed = Math.max(1, Math.min(span, Math.floor((Date.parse(`${todayISO()}T00:00:00Z`) - start) / dayMs) + 1));
    const run = (pick: (x: { cur: number; ref: number }) => number, length: number) => {
      const out = new Array<number>(length).fill(0);
      for (const x of days) if (x.d >= 0 && x.d < length) out[x.d] += Number(pick(x));
      for (let i = 1; i < length; i += 1) out[i] += out[i - 1];
      return out;
    };
    return { cur: run((x) => x.cur, elapsed), ref: run((x) => x.ref, span) };
  }, [data.by_day, from, to]);
  // Carga de fin de mes: qué parte de la venta de cada mes cerrado se facturó en sus últimos siete días.
  const closed = data.by_month.filter((m, i) => !(partialLast && i === data.by_month.length - 1) && Number(m.amount) > 0 && m.late !== undefined);
  const lateShare = (m: { amount: number; late?: number }) => Math.max(0, Math.min(1, Number(m.late ?? 0) / Number(m.amount)));
  const lateTotal = closed.reduce((n, m) => n + Number(m.amount), 0);
  const lateAll = lateTotal > 0 ? closed.reduce((n, m) => n + Number(m.late ?? 0), 0) / lateTotal : null;
  // Concentración: qué parte de la venta hacen los cinco clientes que más compraron.
  const base = Number(data.top_total ?? data.total);
  const top5 = [...groups].sort((a, b) => b.amount - a.amount).slice(0, 5).reduce((n, g) => n + Math.max(0, g.amount), 0);
  const concentration = base > 0 && groups.length > 5 ? Math.round((top5 / base) * 100) : null;

  return (
    <MoneyProvider value={money}>
    <section className="flex flex-col gap-4" aria-label={t("Ventas reales (SAP)")} aria-busy={loading} ref={root} onPointerDownCapture={holdPlace} onKeyDownCapture={holdPlace}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-lg font-medium"><Tr>Ventas reales (SAP)</Tr></h2>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          <span><Tr>Facturación neta: facturas menos notas crédito, sin IVA.</Tr></span>
          {/* Mercado internacional: en qué moneda están las cifras, para que una captura no se lea en la moneda equivocada. */}
          {intl && (
            <span className="sala-pill" data-testid="moneda-cifras">
              {usd ? <><Tr>Cifras en</Tr> <b>USD</b> · <Tr>TRM del día de cada factura</Tr></>
                : picked === "USD" && raw.usd_from ? <><Tr>Cifras en</Tr> <b>COP</b> · {t("solo hay TRM para pasar a dólares desde")} {formatDate(raw.usd_from, locale)}</>
                  : <><Tr>Cifras en</Tr> <b>COP</b></>}
            </span>
          )}
          <span className="sala-pill"><span className="sala-vivo" aria-hidden /><Tr>Actualizado</Tr> <b><Fmt datetime={data.loaded_at} /></b></span>
        </p>
      </div>
      {failed && (
        <p role="alert" className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm" data-testid="ventas-error">
          <Tr>No se pudieron consultar las ventas con esa selección. Se conserva la anterior; inténtalo de nuevo.</Tr>
        </p>
      )}
      {/* Con filtros puestos, la barra se queda a la vista mientras se recorren los tableros. */}
      <div className={`flex min-h-8 flex-wrap items-center gap-2 text-sm ${active.length || nationalOn ? "sala-filtros" : ""}`} aria-live="polite" data-tablero>
        {active.length === 0 && !nationalOn ? <span className="text-muted"><Tr>Toca cualquier mes, barra, cliente o país para ver solo sus ventas en todos los tableros; puedes elegir varios.</Tr></span> : (
          <>
            <span className="text-muted"><Tr>Viendo solo</Tr>:</span>
            {nationalOn && (
              <button type="button" className="badge badge-info inline-flex items-center gap-1" onClick={() => openHome(false)} data-testid="filtro-mercado-nacional"
                aria-label={`${t("Quitar filtro")} ${t("Mercado nacional")}`}><Tr>Mercado nacional</Tr> <X size={12} aria-hidden /></button>
            )}
            {active.map((f) => (
              <button key={`${f.dimension}:${f.key}`} type="button" className="badge badge-info inline-flex items-center gap-1" onClick={() => toggle(f.dimension, f.key)}
                aria-label={`${t("Quitar filtro")} ${f.label}`}>{f.label} <X size={12} aria-hidden /></button>
            ))}
            <button type="button" className="link sala-quitar text-sm" onClick={clearAll}><Tr>Quitar filtros</Tr></button>
          </>
        )}
      </div>
      <div className={`space-y-4 transition-opacity ${loading ? "opacity-60" : ""}`}>
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4" data-tablero data-testid="telemetria">
          <Ficha label={t("Ventas facturadas")} sub={<>{formatNumber(data.invoices)} {t(data.invoices === 1 ? "factura" : "facturas")}
            {cumulative && totalPrev !== null && totalPrev > 0 && <span className="text-muted" data-testid="acumulado-leyenda"> · <span className="acumulado-muestra" aria-hidden /> <Tr>acumulado</Tr> <span className="acumulado-muestra acumulado-muestra-ref" aria-hidden /> <Tr>comparación</Tr></span>}</>}
            chart={cumulative ? <Acumulado cur={cumulative.cur} prev={totalPrev !== null && totalPrev > 0 ? cumulative.ref : null}
              label={`${t("Venta acumulada día a día")}${totalPrev !== null && totalPrev > 0 ? `. ${basis}` : ""}`} /> : undefined}>
            <Cuenta value={totalNow} format={millions} /><small>{t(total.unit)}</small>
          </Ficha>
          <Ficha label={t("Crecimiento")} sub={totalPrev !== null && totalPrev > 0 ? <>{t("Antes")}: {money.compact(totalPrev)}</> : t("Sin base para comparar")}
            series={series} tone={growth !== null && growth < 0 ? "var(--danger)" : "var(--olive)"}>
            {growth === null ? "—" : <span style={{ color: growth < 0 ? "var(--danger)" : "var(--olive)" }}>
              <Cuenta value={growth} format={(v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v) >= 10 ? Math.round(Math.abs(v)) : Math.abs(v).toFixed(1).replace(".", ",")} %`} />
            </span>}
          </Ficha>
          <Ficha label={t("Clientes con compra")} sub={concentration === null ? undefined : <>{t("Los 5 primeros hacen el")} <b className="num font-medium text-ink">{concentration} %</b> {t("de la venta")}</>}>
            <Cuenta value={Number(data.customers)} format={(v) => formatNumber(Math.round(v))} />
          </Ficha>
          <Ficha label={t("Factura promedio")} sub={<>{t("Venta neta entre el número de facturas")}</>}>
            {data.invoices > 0 ? <Cuenta value={totalNow / data.invoices} format={(v) => money.compact(v)} /> : "—"}
          </Ficha>
        </div>
        {intl && growthUsd !== null && growthCop !== null ? (
          <p className="text-sm text-ink-2" data-testid="efecto-cambiario">
            <Tr>Crecimiento en USD</Tr>: <b className="num font-medium text-ink">{signed(growthUsd)} %</b> · <Tr>en COP</Tr>: <b className="num font-medium text-ink">{signed(growthCop)} %</b>.{" "}
            <span className="text-muted"><Tr>La diferencia</Tr> ({signed(growthCop - growthUsd)} {t(Math.abs(growthCop - growthUsd) === 1 ? "punto" : "puntos")}) <Tr>es tasa de cambio: cada factura entra en pesos a la TRM de su día.</Tr></span>
          </p>
        ) : usd && !usdPrev && raw.compare.available ? (
          <p className="text-sm text-muted" data-testid="efecto-cambiario"><Tr>Sin TRM en el periodo de comparación: el crecimiento en dólares no se puede calcular.</Tr></p>
        ) : null}
      </div>
      {/* El mapa va después de las fichas: también filtra, y así lo que se elige en él se ve enseguida en los tableros
          de abajo. En pantallas angostas se queda al final, porque ahí ocupa la pantalla entera. Es un panel oscuro por
          sí solo, sin tarjeta detrás, y no se atenúa mientras cargan los datos: avisa con una línea de luz arriba. */}
      {((raw.by_country ?? []).length > 0 || mapHome || raw.by_zone.some((z) => z.key.trim().toUpperCase() !== "EXTERIOR")) && (
        <section className="order-last xl:order-none" data-tablero ref={globeCard} aria-label={t("Ventas facturadas por país")}>
          {/* El mapa hace sus propias cuentas en dólares: recibe el resumen en pesos y, si se eligió COP, sin los dólares. */}
          <SalesMapCard items={copOnly ? (raw.by_country ?? []).map((i) => ({ ...i, usd: null })) : raw.by_country ?? []} zones={raw.by_zone} intl={copOnly && raw.intl ? { ...raw.intl, usd: null } : raw.intl} grandTotal={Number(raw.total)} basis={basis} loading={loading}
            onOpen={() => { if (globeCard.current) anchor.current = { el: globeCard.current, top: 0, at: stamp(), frame: true }; }}
            home={mapHome} selected={mapHome ? (filters.zones.length === 1 ? filters.zones[0] : null) : filters.countries[0] ?? null}>
            <SalesMap items={copOnly ? (raw.by_country ?? []).map((i) => ({ ...i, usd: null })) : raw.by_country ?? []} zones={raw.by_zone} home={mapHome} onHome={openHome} zone={mapHome && filters.zones.length === 1 ? filters.zones[0] : null} onZone={pickZone} top={usd ? asGroups(raw.top) : groups} intl={copOnly && raw.intl ? { ...raw.intl, usd: null } : raw.intl} grandTotal={Number(raw.total)} usdFrom={copOnly ? null : raw.usd_from} basis={basis} loading={loading}
              from={from} to={to} owner={owner} filters={filters} selected={filters.countries[0] ?? null} onSelect={pickCountry} />
          </SalesMapCard>
        </section>
      )}
      <div className={`space-y-4 transition-opacity ${loading ? "opacity-60" : ""}`}>
        {/* Las listas largas no estiran su tarjeta: tienen alto fijo y su propia barra a la derecha. Las dos tarjetas de una fila miden lo mismo. */}
        <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <section className="glass" data-tablero>
            <div className="card-header flex-wrap gap-2">
              <h3 className="card-title"><Tr>Ventas facturadas por mes</Tr></h3>
              <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <span><span className="num text-lg font-medium">{total.value}</span> <span className="text-muted">{total.unit} · {data.invoices} {t("facturas")} · {data.customers} {t("clientes")}</span></span>
                <Growth amount={Number(data.total)} prev={data.total_prev === null ? null : Number(data.total_prev)} basis={basis} />
              </p>
            </div>
            <div className="p-4">
              <ColumnChart format={money.compact} barLabel={barLabel} trend={{ label: t("Media móvil de 3 meses"), average: t("Promedio del periodo"), skipLast: partialLast }}
                {...(data.by_month.length > 1 || filters.months.length ? { picked: filters.months, onPick: (k: string) => toggle("months", k), pickHint: t("Toca para filtrar") } : {})}
                items={data.by_month.map((m) => ({ key: m.month, label: formatMonth(m.month, locale), value: Math.max(0, Number(m.amount)) }))} />
              <p className="mt-2 text-xs text-muted" data-testid="leyenda-ventas-mes">
                <Tr>{usd ? "Cifra de cada barra en miles de dólares." : "Cifra de cada barra en millones de pesos."}</Tr>
                {data.by_month.length - (partialLast ? 1 : 0) >= 3 && (
                  <> <span className="chart-tendencia-muestra" aria-hidden /> <Tr>Media móvil de 3 meses</Tr> · <span className="chart-promedio-muestra" aria-hidden /> <Tr>Promedio del periodo</Tr>
                    {data.by_month.length - (partialLast ? 1 : 0) >= 4 && <> · <Tr>En verde los picos y en rojo los valles: meses a más de una desviación estándar del promedio</Tr></>}
                    {partialLast && <> · <Tr>sin el mes en curso, que no ha terminado</Tr></>}.</>
                )}
              </p>
            </div>
          </section>
          <section className="card" data-tablero>
            <div className="card-header"><h3 className="card-title"><Tr>Ventas facturadas por canal</Tr></h3></div>
            <div className="p-3">
              <ChannelRings items={data.by_channel} picked={filters.channels} onToggle={(k) => toggle("channels", k)} />
              <PickBars title={t("Ventas facturadas por canal")} items={data.by_channel} picked={filters.channels} onToggle={(k) => toggle("channels", k)} color="var(--brand)"
                dots={data.by_channel.map((c, i) => (Number(c.amount) > 0 ? RING_COLORS[data.by_channel.filter((x, j) => j < i && Number(x.amount) > 0).length] : undefined) ?? "var(--pista)")} />
            </div>
          </section>
        </div>
        <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <section className="card" data-tablero>
            <div className="card-header flex-wrap gap-2">
              <h3 className="card-title"><Tr>Clientes que más compraron</Tr></h3>
              <span className="text-xs text-muted">{concentration !== null && <span data-testid="concentracion"><Tr>Los 5 primeros</Tr>: <b className="num font-medium text-ink">{concentration} %</b> · </span>}{basis}</span>
            </div>
            <div className="p-4">
              <div className="scroll-lista max-h-[24.5rem]" data-testid="lista-con-barra">
              <SapSalesTop key={topKey} groups={groups} total={Number(data.top_total ?? data.total)} from={from} to={to} owner={owner} filters={filters} market={market} basis={basis}
                picked={filters.customers} onToggle={toggleCustomer} />
              </div>
              <p className="mt-3 text-xs text-muted"><Tr>Las sucursales de un mismo cliente van sumadas; la flecha abre cada una.</Tr> <Tr>El porcentaje de cada cliente es su participación en las ventas del periodo; el de cada sucursal, su parte dentro del cliente.</Tr></p>
            </div>
          </section>
          <section className="card" data-tablero>
            <div className="card-header"><h3 className="card-title"><Tr>Ventas facturadas por zona</Tr></h3></div>
            <div className="p-3"><div className="scroll-lista max-h-[24.5rem]"><PickBars title={t("Ventas facturadas por zona")} items={data.by_zone} picked={filters.zones} onToggle={(k) => toggle("zones", k)} color="var(--accent)" tone="oliva" /></div></div>
          </section>
        </div>
        <div className="grid gap-4 xl:grid-cols-2">
          <section className="card" data-tablero>
            <div className="card-header flex-wrap gap-2">
              <h3 className="card-title"><Tr>Ventas facturadas por familia de productos</Tr></h3>
              <span className="text-xs text-muted"><Tr>Familia del artículo en SAP</Tr></span>
            </div>
            <div className="p-4"><div className="scroll-lista max-h-[22rem]" data-testid="lista-con-barra"><SalesByFamily items={data.by_family ?? []} basis={basis} picked={filters.families} onToggle={(k) => toggle("families", k)} /></div></div>
          </section>
          <section className="card" data-tablero>
            <div className="card-header flex-wrap gap-2">
              <h3 className="card-title"><Tr>Ventas facturadas por subgrupo o segmento</Tr></h3>
              <span className="text-xs text-muted"><Tr>Constructores del mercado nacional, por segmento</Tr></span>
            </div>
            <div className="p-4"><div className="scroll-lista max-h-[22rem]" data-testid="lista-con-barra"><SalesByGroup items={data.by_group ?? []} basis={basis} picked={filters.groups} onToggle={(k) => toggle("groups", k)} /></div></div>
          </section>
        </div>
        <div className={`grid gap-4 ${lateAll !== null ? "xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" : ""}`}>
        <section className="card" data-tablero>
          <div className="card-header flex-wrap gap-2">
            <h3 className="card-title"><Tr>Ventas facturadas por asesor</Tr></h3>
            <span className="text-xs text-muted"><Tr>Vendedor de SAP y su usuario del CRM</Tr></span>
          </div>
          <div className="p-4">
            <div className="scroll-lista max-h-[22rem]" data-testid="lista-con-barra"><SalesBySeller items={data.by_seller ?? []} basis={basis} picked={filters.sellers} onToggle={(k) => toggle("sellers", k)} goals={sellerGoals} /></div>
            {unlinked.length > 0 && (
              <p className="mt-3 text-xs text-muted" data-testid="vendedores-sin-relacionar">
                {unlinked.length} {t(unlinked.length === 1 ? "vendedor de SAP sin relacionar con un usuario del CRM" : "vendedores de SAP sin relacionar con un usuario del CRM")}.{" "}
                {canLinkSellers
                  ? <Link href="/configuracion/sap#vendedores" className="link"><Tr>Relacionarlos en Configuración</Tr></Link>
                  : <Tr>Un administrador los relaciona en Configuración → SAP.</Tr>}
              </p>
            )}
          </div>
        </section>
        {lateAll !== null && (
          <section className="card" data-tablero data-testid="carga-fin-de-mes">
            <div className="card-header flex-wrap gap-2">
              <h3 className="card-title"><Tr>Carga de fin de mes</Tr></h3>
              <span className="text-xs text-muted"><Tr>Últimos 7 días de cada mes</Tr></span>
            </div>
            <div className="p-4">
              <p className="kpi-value"><span className="num">{Math.round(lateAll * 100)} %</span><span className="kpi-unit max-w-full whitespace-normal leading-snug max-sm:mt-1 max-sm:ml-0 max-sm:block"><Tr>de la venta se factura en la última semana del mes</Tr></span></p>
              <ul className="mt-4 grid grid-cols-6 gap-x-1 gap-y-3" aria-label={t("Carga de fin de mes")}>
                {closed.map((m) => {
                  const share = lateShare(m), heavy = share >= 0.4;
                  return (
                    <li key={m.month} className="flex flex-col items-center gap-1" title={`${formatMonth(m.month, locale)}: ${Math.round(share * 100)} % · ${money.full(Number(m.late ?? 0))}`}>
                      <span className="grid h-8 w-8 place-items-center" aria-hidden>
                        <span className="block rounded-full transition-all duration-700" style={{ width: `${Math.round(6 + share * 26)}px`, height: `${Math.round(6 + share * 26)}px`, background: heavy ? "var(--amber)" : "var(--ice)", boxShadow: `0 0 10px ${heavy ? "rgba(242,184,102,.5)" : "rgba(159,210,242,.4)"}` }} />
                      </span>
                      <span className="num text-xs font-medium">{Math.round(share * 100)} %</span>
                      <span className="sala-mono !text-[0.62rem]">{formatMonth(m.month, locale).split(" ")[0]}</span>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-4 text-xs text-muted"><Tr>Una semana pareja sería cerca del 23 %. En ámbar, los meses con 40 % o más: mucha venta al cierre presiona despachos y cartera.</Tr> <Tr>Sin el mes en curso.</Tr></p>
            </div>
          </section>
        )}
        </div>
        {health && <CustomerHealth health={health} />}
      </div>
    </section>
    </MoneyProvider>
  );
}
