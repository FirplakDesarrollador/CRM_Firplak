"use client";

import { useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import { AlVer } from "@/components/dashboard/AlVer";
import { ColumnChart } from "@/components/dashboard/Charts";
import { Tr } from "@/components/ui/Tr";
import { Fmt } from "@/components/ui/Fmt";
import { useLocale, useT } from "@/lib/i18n/client";
import { formatCompactCurrency, formatCurrency, formatDate, formatMillions, formatMonth, formatNumber, todayISO } from "@/lib/format";
import { loadSalesSummary, type SalesFilters, type SalesMarket, type SalesSlice, type SalesSummary } from "@/lib/sap/sales";
import { NO_FILTERS } from "@/lib/sap/filters";
import { SalesByFamily, SalesByGroup, SalesBySeller, groupLabel } from "./SapSalesBreakdowns";
import { SalesMap } from "./SalesMap";
import { Growth, SapSalesTop, type SalesGroup } from "./SapSalesTop";

/** Nombre de un grupo de sucursales: lo que sus nombres de SAP tienen en común al principio («ALMACENES ACME S A S»). */
export function groupName(names: string[]) {
  if (names.length <= 1) return names[0] ?? "";
  const words = names.map((n) => n.trim().split(/\s+/));
  const common: string[] = [];
  for (let i = 0; i < words[0].length; i++) {
    if (words.every((w) => w[i]?.toUpperCase() === words[0][i].toUpperCase())) common.push(words[0][i]); else break;
  }
  return common.length ? common.join(" ") : names[0];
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
function PickBars({ title, items, picked, onToggle, color }: {
  title: string; items: SalesSlice[]; picked: string[]; onToggle: (key: string) => void; color: string;
}) {
  const t = useT();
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
            <button type="button" aria-pressed={on} onClick={() => onToggle(item.key)} title={`${formatCurrency(Number(item.amount))} · ${t(on ? "Toca para quitar el filtro" : "Toca para filtrar")}`}
              className={`grid w-full grid-cols-[minmax(6rem,11rem)_1fr] items-center gap-3 rounded-lg px-1.5 py-1 text-left transition-opacity hover:bg-[color-mix(in_srgb,var(--brand)_6%,transparent)] ${on ? "bg-[color-mix(in_srgb,var(--brand)_10%,transparent)]" : ""} ${dim ? "opacity-45" : ""}`}>
              <span className={`truncate text-sm ${on ? "font-semibold text-ink" : "font-medium text-ink-2"}`}>{item.key}</span>
              <span className="flex items-center gap-2">
                <span className="chart-crece-x h-[18px] rounded-r-[4px] transition-[width] duration-500 ease-out motion-reduce:transition-none"
                  style={{ width: `${Math.max(Number(item.amount) > 0 ? 1.5 : 0, (Math.max(0, Number(item.amount)) / max) * 82)}%`, background: color, "--i": i } as React.CSSProperties} />
                <span className="num whitespace-nowrap text-xs font-semibold text-ink">{formatCompactCurrency(Number(item.amount))}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul></AlVer>
  );
}

/**
 * Ventas reales de SAP con tableros que se filtran entre sí: al tocar un canal, una zona, un cliente, una familia, un
 * subgrupo o segmento, un asesor o un país, todos los demás muestran solo lo de esa selección. Se pueden sumar varias.
 */
export function SapSalesExplorer({ initial, from, to, owner, market = null, canLinkSellers = false }: {
  initial: SalesSummary; from: string; to: string; owner: string | null; market?: SalesMarket; canLinkSellers?: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const [data, setData] = useState(initial);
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
    if (el) anchor.current = { el, top: el.getBoundingClientRect().top, at: performance.now() };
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

  const apply = (next: SalesFilters) => {
    setFilters(next);
    start(async () => {
      const fresh = await loadSalesSummary(from, to, owner, next, market).catch(() => null);
      if (fresh) setData(fresh);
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
    if (globeCard.current) anchor.current = { el: globeCard.current, top: 0, at: performance.now(), frame: true };
    apply({ ...filters, countries: key ? [key] : [] });
  };
  // Colombia por zonas dentro del mismo mapa. Entrar no filtra nada; elegir una zona filtra los demás tableros por
  // ella (como en «Ventas por zona»), y con eso los clientes que más compran pasan a ser los de la zona.
  // Quien solo tiene venta nacional entra directo a Colombia.
  const [mapHome, setMapHome] = useState(() => (initial.by_country ?? []).length === 0);
  const openHome = (open: boolean) => {
    if (globeCard.current) anchor.current = { el: globeCard.current, top: 0, at: performance.now(), frame: true };
    setMapHome(open);
    if (open ? filters.countries.length : filters.zones.length) apply({ ...filters, countries: [], zones: open ? filters.zones : [] });
  };
  const pickZone = (key: string | null) => {
    if (globeCard.current) anchor.current = { el: globeCard.current, top: 0, at: performance.now(), frame: true };
    apply({ ...filters, countries: [], zones: key ? [key] : [] });
  };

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
  const groups: SalesGroup[] = data.top.map((g) => ({
    key: g.key, amount: Number(g.amount), prev: g.prev === null ? null : Number(g.prev), branches: g.branches,
    name: g.crm_name ?? (groupName(g.names ?? []) || g.key),
  }));
  const toggleCustomer = (key: string) => {
    const name = groups.find((g) => g.key === key)?.name;
    if (name) setCustomerNames((prev) => ({ ...prev, [key]: name }));
    toggle("customers", key);
  };
  const DIMENSIONS: (keyof SalesFilters)[] = ["channels", "zones", "customers", "families", "groups", "sellers", "countries"];
  const active = DIMENSIONS.flatMap((dimension) => filters[dimension].map((key) => ({
    dimension, key, label: dimension === "customers" ? customerNames[key] ?? key : dimension === "groups" ? groupLabel(key) : key,
  })));
  const total = formatMillions(Number(data.total));
  // Las listas con filas abiertas se vuelven a montar con cada selección: lo abierto era de la selección anterior.
  const topKey = JSON.stringify(filters);
  // El mes en curso todavía no está completo: no entra en el cálculo de la tendencia.
  const partialLast = data.by_month.at(-1)?.month === todayISO().slice(0, 7);
  // La cifra de cada barra va en millones con separador de miles: «5,242» son 5.242 millones de pesos.
  const barLabel = (v: number) => formatNumber(Math.round(v / 1e6));
  const unlinked = (data.by_seller ?? []).filter((s) => !s.user && s.key !== "Sin vendedor");

  return (
    <section className="space-y-4" aria-label={t("Ventas reales (SAP)")} aria-busy={loading} ref={root} onPointerDownCapture={holdPlace} onKeyDownCapture={holdPlace}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-lg font-medium"><Tr>Ventas reales (SAP)</Tr></h2>
        <p className="text-xs text-muted"><Tr>Facturación neta: facturas menos notas crédito, sin IVA.</Tr> · <Tr>Actualizado</Tr> <Fmt datetime={data.loaded_at} /></p>
      </div>
      <div className="flex min-h-8 flex-wrap items-center gap-2 text-sm" aria-live="polite" data-tablero>
        {active.length === 0 ? <span className="text-muted"><Tr>Toca cualquier barra, cliente o país para ver solo sus ventas en todos los tableros; puedes elegir varios.</Tr></span> : (
          <>
            <span className="text-muted"><Tr>Viendo solo</Tr>:</span>
            {active.map((f) => (
              <button key={`${f.dimension}:${f.key}`} type="button" className="badge badge-info inline-flex items-center gap-1" onClick={() => toggle(f.dimension, f.key)}
                aria-label={`${t("Quitar filtro")} ${f.label}`}>{f.label} <X size={12} aria-hidden /></button>
            ))}
            <button type="button" className="link text-sm" onClick={() => apply(NO_FILTERS)}><Tr>Quitar filtros</Tr></button>
          </>
        )}
      </div>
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
              <ColumnChart format={formatCompactCurrency} barLabel={barLabel} trend={{ label: t("Media móvil de 3 meses"), average: t("Promedio del periodo"), skipLast: partialLast }}
                items={data.by_month.map((m) => ({ key: m.month, label: formatMonth(m.month, locale), value: Math.max(0, Number(m.amount)) }))} />
              <p className="mt-2 text-xs text-muted" data-testid="leyenda-ventas-mes">
                <Tr>Cifra de cada barra en millones de pesos.</Tr>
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
            <div className="p-3"><PickBars title={t("Ventas facturadas por canal")} items={data.by_channel} picked={filters.channels} onToggle={(k) => toggle("channels", k)} color="var(--brand)" /></div>
          </section>
        </div>
        <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <section className="card" data-tablero>
            <div className="card-header flex-wrap gap-2">
              <h3 className="card-title"><Tr>Clientes que más compraron</Tr></h3>
              <span className="text-xs text-muted">{basis}</span>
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
            <div className="p-3"><div className="scroll-lista max-h-[24.5rem]"><PickBars title={t("Ventas facturadas por zona")} items={data.by_zone} picked={filters.zones} onToggle={(k) => toggle("zones", k)} color="var(--accent)" /></div></div>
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
        <section className="card" data-tablero>
          <div className="card-header flex-wrap gap-2">
            <h3 className="card-title"><Tr>Ventas facturadas por asesor</Tr></h3>
            <span className="text-xs text-muted"><Tr>Vendedor de SAP y su usuario del CRM</Tr></span>
          </div>
          <div className="p-4">
            <div className="scroll-lista max-h-[22rem]" data-testid="lista-con-barra"><SalesBySeller items={data.by_seller ?? []} basis={basis} picked={filters.sellers} onToggle={(k) => toggle("sellers", k)} /></div>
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
      </div>
      {/* El mapa va al final: es la vista del mercado internacional, con su propio total. Es un panel oscuro por sí
          solo, sin tarjeta detrás, y no se atenúa mientras cargan los datos: avisa con una línea de luz arriba. */}
      {((data.by_country ?? []).length > 0 || mapHome || data.by_zone.some((z) => z.key.trim().toUpperCase() !== "EXTERIOR")) && (
        <section data-tablero ref={globeCard} aria-label={t("Ventas facturadas por país")}>
          <SalesMap items={data.by_country ?? []} zones={data.by_zone} home={mapHome} onHome={openHome} zone={mapHome && filters.zones.length === 1 ? filters.zones[0] : null} onZone={pickZone} top={groups} intl={data.intl} grandTotal={Number(data.total)} usdFrom={data.usd_from} basis={basis} loading={loading}
            from={from} to={to} owner={owner} filters={filters} selected={filters.countries[0] ?? null} onSelect={pickCountry} />
        </section>
      )}
    </section>
  );
}
