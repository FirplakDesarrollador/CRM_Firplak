"use client";

import { useCallback, useId, useLayoutEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { X } from "lucide-react";
import { useT } from "@/lib/i18n/client";
import { formatCompactCurrency, formatCurrency } from "@/lib/format";
import { AlVer } from "@/components/dashboard/AlVer";
import { REAL_LAYERS, layerBackground } from "./real-layers";
import { FILTER_KEYS, FILTER_PARAMS, cleanKey, type FilterKey, type ScreenFilters } from "./screen-filters";

type Row = { dimension: string; key: string; invoiced: number; backlog: number; opportunities: number; projected: number };
const total = (r: Row) => r.invoiced + r.backlog + r.opportunities + r.projected;
/** Parte del pronóstico de la fila que ya está en firme: lo facturado más los pedidos y entregas abiertos. */
const firmShare = (r: Row) => Math.min(1, Math.max(0, (r.invoiced + r.backlog) / total(r)));
const pct = (n: number) => `${Math.round(n * 100)} %`;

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

type Kind = "pie" | "ring" | "rank";
const BOARDS: { dimension: string; filter: FilterKey; title: string; kind: Kind }[] = [
  { dimension: "channel", filter: "channel", title: "Pronóstico por canal", kind: "pie" },
  { dimension: "zone", filter: "zone", title: "Pronóstico por zona", kind: "ring" },
  { dimension: "seller", filter: "seller", title: "Pronóstico por vendedor", kind: "rank" },
  { dimension: "group", filter: "group", title: "Pronóstico por subgrupo o segmento", kind: "rank" },
  { dimension: "country", filter: "country", title: "Pronóstico por país", kind: "rank" },
];

/** Tajadas con tono propio en el pastel y el anillo (un solo color, de claro a oscuro, para no confundirse con
 * los colores de las capas); de ahí en adelante van juntas en «las demás». */
const SLICES = 6;
const CAT = (i: number) => (i < SLICES ? `var(--cat-${i + 1})` : "var(--cat-rest)");

/** Lo que una fila o una tajada le pide al resumen flotante: mostrarse con el cursor encima y quitarse al salir. */
type Hover = (r: Row) => {
  onPointerEnter: (e: React.PointerEvent) => void; onPointerMove: (e: React.PointerEvent) => void; onPointerLeave: () => void;
  onFocus: (e: React.FocusEvent) => void; onBlur: () => void;
};
type BoardProps = { rows: Row[]; whole: number; picked: string | null | undefined; pick: (key: string) => void; hover: Hover };
/** Las capas de la fila en texto, para quien usa lector de pantalla (el resumen flotante es solo para la vista). */
const layersText = (r: Row, t: (s: string) => string) =>
  REAL_LAYERS.filter((l) => r[l.key] > 0).map((l) => `${t(l.label)}: ${formatCurrency(r[l.key])}`).join(". ");

/**
 * Resumen de una fila: cuánto es facturado, pedidos, oportunidades y proyección. Sale con el cursor en cualquier parte
 * de la fila (nombre, cifra o barra) o de su tajada, y lo sigue; con el teclado, junto a la fila enfocada. No depende
 * del aviso del navegador, que tarda y no siempre sale.
 */
function useRowSummary() {
  const [row, setRow] = useState<Row | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const at = useRef({ x: 0, y: 0 });
  const place = useCallback(() => {
    const el = card.current;
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight;
    const x = Math.max(8, Math.min(at.current.x + 16, window.innerWidth - w - 8));
    const below = at.current.y + 18;
    const y = Math.max(8, below + h > window.innerHeight - 8 ? at.current.y - h - 12 : below);
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }, []);
  useLayoutEffect(place, [row, place]);
  const show = (r: Row) => setRow((old) => (old && old.dimension === r.dimension && old.key === r.key ? old : r));
  const hover: Hover = (r) => {
    const follow = (e: React.PointerEvent) => {
      if (e.pointerType !== "mouse") return; // con el dedo no hay «pasar por encima»: el toque filtra
      at.current = { x: e.clientX, y: e.clientY };
      show(r);
      place();
    };
    return {
      onPointerEnter: follow, onPointerMove: follow, onPointerLeave: () => setRow(null),
      onFocus: (e) => {
        if (!e.currentTarget.matches(":focus-visible")) return;
        const box = e.currentTarget.getBoundingClientRect();
        at.current = { x: box.left + 24, y: box.bottom - 12 };
        show(r);
      },
      onBlur: () => setRow(null),
    };
  };
  return { row, card, hover };
}

function RowSummary({ row, card }: { row: Row | null; card: React.RefObject<HTMLDivElement | null> }) {
  const t = useT();
  if (!row) return null;
  const sum = total(row);
  return (
    <div ref={card} role="tooltip" data-testid="resumen-de-fila"
      className="pointer-events-none fixed left-0 top-0 z-50 w-max min-w-[15rem] max-w-[calc(100vw-1rem)] rounded-[10px] border border-line bg-surface px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 flex items-baseline justify-between gap-4 font-semibold text-ink">
        <span className="min-w-0 truncate">{cleanKey(row.key)}</span>
        <span className="num whitespace-nowrap">{formatCurrency(sum)}</span>
      </p>
      {REAL_LAYERS.filter((l) => row[l.key] > 0).map((l) => (
        <p key={l.key} className="flex items-center justify-between gap-4 text-ink-2">
          <span className="flex items-center gap-1.5"><span className="h-2 w-2 shrink-0 rounded-full" style={{ background: layerBackground(l) }} />{t(l.label)}</span>
          <span className="num whitespace-nowrap font-medium text-ink">{formatCurrency(row[l.key])}
            <span className="ml-1.5 inline-block w-9 text-right font-normal text-muted">{sum > 0 ? pct(row[l.key] / sum) : ""}</span></span>
        </p>
      ))}
    </div>
  );
}

/** Tajada de pastel (r0 = 0) o de anillo entre los ángulos a0 y a1, en radianes desde las 12 y en el sentido del reloj. */
function slicePath(r0: number, r1: number, a0: number, a1: number) {
  const p = (r: number, a: number) => `${(r * Math.sin(a)).toFixed(2)},${(-r * Math.cos(a)).toFixed(2)}`;
  const big = a1 - a0 > Math.PI ? 1 : 0;
  return r0 > 0
    ? `M${p(r1, a0)}A${r1},${r1} 0 ${big} 1 ${p(r1, a1)}L${p(r0, a1)}A${r0},${r0} 0 ${big} 0 ${p(r0, a0)}Z`
    : `M0,0L${p(r1, a0)}A${r1},${r1} 0 ${big} 1 ${p(r1, a1)}Z`;
}

/** Pastel o anillo: las tajadas mayores con su color y el resto junto. El centro del anillo lleva el total. */
function Wheel({ rows, whole, picked, pick, hover, ring, label }: BoardProps & { ring: boolean; label: string }) {
  const t = useT();
  const id = useId().replace(/:/g, "");
  const head = rows.slice(0, SLICES), tail = rows.slice(SLICES);
  const rest = tail.reduce((n, r) => n + total(r), 0);
  // «Las demás» también dice de qué está hecha: la suma de las capas de las filas que junta.
  const others: Row = { dimension: rows[0]?.dimension ?? "", key: t("Las demás"), invoiced: 0, backlog: 0, opportunities: 0, projected: 0 };
  for (const r of tail) for (const l of REAL_LAYERS) others[l.key] += r[l.key];
  const parts = [...head.map((r, i) => ({ key: r.key as string | null, row: r, value: total(r), color: CAT(i), dark: i >= 3 })), ...(rest > 0 ? [{ key: null, row: others, value: rest, color: CAT(SLICES), dark: true }] : [])];
  const r0 = ring ? 58 : 0, r1 = 100, gap = parts.length > 1 ? (ring ? 0.035 : 0.014) : 0;
  let a = 0;
  const drawn = parts.map((p) => {
    const da = (p.value / whole) * Math.PI * 2, a0 = a, mid = a + da / 2;
    a += da;
    // Una sola tajada es el círculo completo: se dibuja en dos mitades porque un arco de 360° no existe.
    const d = parts.length === 1
      ? `${slicePath(r0, r1, 0, Math.PI)}${slicePath(r0, r1, Math.PI, Math.PI * 2)}`
      : slicePath(r0, r1, a0 + gap / 2, Math.max(a0 + gap / 2 + 0.004, a0 + da - gap / 2));
    return { ...p, d, mid, share: p.value / whole };
  });
  return (
    <svg viewBox="-112 -112 224 224" className="sala-rueda mx-auto block w-full max-w-[13.5rem] flex-none" role="img" aria-label={label}>
      {/* La rueda se descubre girando desde las 12, como la aguja de un reloj: un barrido sobre todas las tajadas. */}
      <mask id={`${id}-barrido`} maskUnits="userSpaceOnUse" x={-112} y={-112} width={224} height={224}>
        <circle r={56} fill="none" stroke="#fff" strokeWidth={112} pathLength={1} transform="rotate(-90)" className="sala-barrido" />
      </mask>
      <g mask={`url(#${id}-barrido)`}>
        {drawn.map((p) => {
          const on = picked === p.key, dim = Boolean(picked) && !on;
          const { onFocus: _f, onBlur: _b, ...mouse } = hover(p.row);
          return (
            <g key={p.key ?? "resto"} className={p.key ? "tajada" : undefined} opacity={dim ? 0.35 : 1} onClick={p.key ? () => pick(p.key!) : undefined} {...mouse}>
              <path d={p.d} fill={p.color} fillRule="evenodd" />
              {p.share >= 0.08 && parts.length > 1 && (
                <text x={(ring ? (r0 + r1) / 2 : 62) * Math.sin(p.mid)} y={-(ring ? (r0 + r1) / 2 : 62) * Math.cos(p.mid) + 4} textAnchor="middle" className={p.dark ? "rotulo claro" : "rotulo"}>{pct(p.share)}</text>
              )}
            </g>
          );
        })}
      </g>
      {ring && (
        <>
          <circle r={r0 - 5} className="centro" />
          <text y={-11} textAnchor="middle" className="centro-ceja">{t("Total").toUpperCase()}</text>
          <text y={12} textAnchor="middle" className="centro-cifra">{formatCompactCurrency(whole)}</text>
          <text y={30} textAnchor="middle" className="centro-nota">{rows.length} {t(rows.length === 1 ? "zona" : "zonas")}</text>
        </>
      )}
    </svg>
  );
}

/** Fila de un tablero: nombre, cifra y participación, con la barra que elija el tablero. */
function RowButton({ r, whole, picked, pick, hover, lead, bar }: Omit<BoardProps, "rows"> & { r: Row; lead: ReactNode; bar: ReactNode }) {
  const t = useT();
  const on = picked === r.key, sum = total(r);
  return (
    <li>
      <button type="button" aria-pressed={on} onClick={() => pick(r.key)} {...hover(r)}
        className={`grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1 rounded-lg px-2 py-1.5 text-left transition-opacity hover:bg-[color-mix(in_srgb,var(--brand)_8%,transparent)] ${picked && !on ? "opacity-45" : ""}`}>
        {lead}
        <span className="truncate text-sm">{cleanKey(r.key)}</span>
        <span className="num whitespace-nowrap text-sm font-medium">{formatCompactCurrency(sum)}
          <span className="ml-1.5 inline-block w-9 text-right text-xs font-normal text-muted">{whole > 0 ? pct(sum / whole) : ""}</span></span>
        <span className="col-span-2 col-start-2">{bar}</span>
        <span className="sr-only">{layersText(r, t)}</span>
      </button>
    </li>
  );
}

/** Las capas de la fila (facturado, pedidos, oportunidades, proyección), a escala de la fila mayor. */
const LayersBar = ({ r, max, i }: { r: Row; max: number; i: number }) => (
  <span className="sala-capas relative block h-2.5 overflow-hidden rounded-full" style={{ background: "var(--pista, transparent)" }} aria-hidden>
    {/* Las capas avanzan desde la izquierda, una fila tras otra (hasta la décima: de ahí en adelante, juntas). */}
    <span className="sala-avanza flex h-full gap-[2px]" style={{ "--i": Math.min(i, 10) } as React.CSSProperties}>
      {REAL_LAYERS.map((l) => (r[l.key] > 0 ? <span key={l.key} className="h-full" style={{ width: `${(r[l.key] / max) * 100}%`, background: layerBackground(l) }} /> : null))}
    </span>
  </span>
);

/** Pastel o anillo a un lado y sus filas al otro: la fila dice el tono de su tajada, la cifra y sus capas. */
function WheelBoard(p: BoardProps & { ring: boolean; label: string }) {
  const max = Math.max(1, ...p.rows.map(total));
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      <Wheel {...p} />
      <ul className="scroll-lista -mx-2 max-h-60 min-w-0 flex-1 space-y-0.5 self-stretch overflow-y-auto" aria-label={p.label}>
        {p.rows.map((r, i) => (
          <RowButton key={r.key} r={r} whole={p.whole} picked={p.picked} pick={p.pick} hover={p.hover}
            lead={<span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: CAT(i) }} aria-hidden />} bar={<LayersBar r={r} max={max} i={i} />} />
        ))}
      </ul>
    </div>
  );
}

/** Clasificación: del mayor al menor, con su puesto y sus capas. */
function RankBoard({ rows, whole, picked, pick, hover, label }: BoardProps & { label: string }) {
  const max = Math.max(1, ...rows.map(total));
  return (
    <ul className="scroll-lista -mx-2 max-h-72 space-y-0.5 overflow-y-auto" aria-label={label}>
      {rows.map((r, i) => (
        <RowButton key={r.key} r={r} whole={whole} picked={picked} pick={pick} hover={hover}
          lead={<span className="num w-5 text-right text-xs text-muted" aria-hidden>{i + 1}</span>} bar={<LayersBar r={r} max={max} i={i} />} />
      ))}
    </ul>
  );
}

/** La frase que abre cada tablero: lo que más importa de su reparto, calculado con las filas que muestra. */
function useHeadline() {
  const t = useT();
  const names = (rows: Row[]) => {
    const n = rows.map((r) => cleanKey(r.key));
    return n.length > 1 ? `${n.slice(0, -1).join(", ")} ${t("y")} ${n.at(-1)}` : n[0];
  };
  return function headline(dimension: string, rows: Row[], whole: number): ReactNode {
    if (rows.length < 2 || !(whole > 0)) return null;
    const share = (n: number) => pct(rows.slice(0, n).reduce((s, r) => s + total(r), 0) / whole);
    const top = Math.min(3, rows.length - 1);
    if (dimension === "channel") {
      // El canal con peso (10 % o más) que menos tiene en firme: ahí está el riesgo del periodo.
      const soft = rows.filter((r) => total(r) / whole >= 0.1 && firmShare(r) < 0.5).sort((a, b) => firmShare(a) - firmShare(b))[0];
      return <><b>{cleanKey(rows[0].key)} {t("pone el")} {share(1)}</b> {t("del periodo.")}{soft && <> <span className="aviso">{cleanKey(soft.key)} {t("tiene solo")} {pct(firmShare(soft))} {t("en firme.")}</span></>}</>;
    }
    if (dimension === "zone") return <><b>{top} {t(top === 1 ? "zona hace el" : "zonas hacen el")} {share(top)}</b>: {names(rows.slice(0, top))}.</>;
    if (dimension === "seller") {
      const n = Math.min(5, rows.length - 1);
      return <><b>{n === 1 ? t("El primero hace el") : `${t("Los")} ${n} ${t("primeros hacen el")}`} {share(n)}</b> {t("entre")} {rows.length} {t("vendedores.")}</>;
    }
    if (dimension === "group") {
      const n = Math.min(2, rows.length - 1);
      return <><b>{names(rows.slice(0, n))}</b> {t(n === 1 ? "es el" : "son el")} {share(n)} {t("entre")} {rows.length} {t("subgrupos.")}</>;
    }
    const soft = rows.reduce((s, r) => s + Math.max(0, r.projected) + Math.max(0, r.opportunities), 0) / whole;
    return <><b>{names(rows.slice(0, top))}</b> {t(top === 1 ? "es el" : "son el")} {share(top)}.{soft >= 0.3 && <> <span className="aviso">{pct(soft)} {t("aún no tiene pedido.")}</span></>}</>;
  };
}

/**
 * El pronóstico repartido en tableros: por canal en pastel, por zona en anillo, por vendedor y por país en
 * clasificación y por subgrupo en bloques. Cada uno abre con una frase que dice lo importante. Al tocar una tajada,
 * un bloque o una fila, toda la página queda filtrada por ella (titular, capas, gráfica y los demás tableros); el
 * tablero tocado sigue mostrando todo, con lo no elegido atenuado. Tocar de nuevo quita el filtro.
 */
export function ForecastBoards({ data, filters }: { data: Row[]; filters: ScreenFilters }) {
  const t = useT();
  const { set, busy } = useFilterNav();
  const headline = useHeadline();
  const summary = useRowSummary();
  const boards = BOARDS.map((b) => ({ ...b, rows: data.filter((r) => r.dimension === b.dimension && total(r) > 0).sort((a, c) => total(c) - total(a)) }))
    .filter((b) => b.rows.length > 0);
  if (!boards.length) return null;
  // Arriba las dos ruedas, a media pantalla cada una; abajo los demás, repartiéndose el ancho.
  const wheels = boards.filter((b) => b.kind === "pie" || b.kind === "ring").length;
  const others = boards.length - wheels;
  const span = (b: (typeof boards)[number]) => (b.kind === "pie" || b.kind === "ring"
    ? (wheels === 1 ? "xl:col-span-6" : "xl:col-span-3")
    : others === 1 ? "xl:col-span-6" : others === 2 ? "xl:col-span-3" : "xl:col-span-2");
  return (
    <div className={`grid gap-4 transition-opacity md:grid-cols-2 xl:grid-cols-6 ${busy ? "opacity-60" : ""}`} aria-busy={busy} data-testid="tableros-pronostico">
      {boards.map((b) => {
        const picked = filters[b.filter];
        const whole = b.rows.reduce((n, r) => n + total(r), 0);
        const props = { rows: b.rows, whole, picked, pick: (key: string) => set({ [b.filter]: picked === key ? null : key }), hover: summary.hover, label: t(b.title) };
        const say = headline(b.dimension, b.rows, whole);
        return (
          <section key={b.dimension} className={`glass min-w-0 p-5 ${span(b)}`} aria-label={t(b.title)} data-tablero={b.kind}>
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="card-title">{t(b.title)}</h3>
              <p className="shrink-0 text-xs text-muted">{t("Toca para filtrar")}</p>
            </div>
            {say && <p className="sala-frase mb-3 mt-1.5 text-sm" data-testid="frase-del-tablero">{say}</p>}
            {/* Cada tablero espera a entrar en pantalla para dibujarse. */}
            <AlVer>
              {b.kind === "pie" || b.kind === "ring" ? <WheelBoard {...props} ring={b.kind === "ring"} />
                : <RankBoard {...props} />}
            </AlVer>
          </section>
        );
      })}
      <RowSummary row={summary.row} card={summary.card} />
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
