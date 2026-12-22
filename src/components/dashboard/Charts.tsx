import { useId } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { formatCompactCurrency, formatCurrency, plural } from "@/lib/format";

import { Tr } from "@/components/ui/Tr";
import { Fmt } from "@/components/ui/Fmt";
import { Val } from "@/components/ui/Val";
import { AlVer } from "./AlVer";
import { niceScale } from "@/components/forecast/scale";
export function KpiTile({ label, value, unit, sub, tone }: {
  label: string; value: string; unit?: string; sub?: React.ReactNode; tone?: "success" | "danger" | "warning";
}) {
  const toneCls = tone === "success" ? "text-success" : tone === "danger" ? "text-danger" : tone === "warning" ? "text-warning" : "text-muted";
  return (
    <div className="glass p-5">
      <p className="eyebrow"><Tr>{label}</Tr></p>
      <p className="kpi-value mt-3">{value}{unit && <span className="kpi-unit"><Tr>{unit}</Tr></span>}</p>
      {sub && <p className={`mt-2 text-xs font-medium ${toneCls}`}>{typeof sub === "string" ? <Tr>{sub}</Tr> : sub}</p>}
    </div>
  );
}

/**
 * Cifras de apoyo agrupadas por tema en un solo panel: pesan menos que las tarjetas principales
 * (`KpiTile`), así la vista tiene protagonista y no una grilla de cifras iguales.
 */
export function KpiGroup({ id, title, className = "", children }: { id: string; title: string; className?: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="glass">
      <div className="card-header"><h2 id={id} className="card-title"><Tr>{title}</Tr></h2></div>
      <div className={`grid grid-cols-2 gap-x-4 gap-y-5 px-5 py-4 ${className}`}>{children}</div>
    </section>
  );
}

export function KpiCell({ label, value, unit, sub, tone }: {
  label: string; value: string; unit?: string; sub?: React.ReactNode; tone?: "success" | "danger" | "warning";
}) {
  const toneCls = tone === "success" ? "text-success" : tone === "danger" ? "text-danger" : tone === "warning" ? "text-warning" : "text-muted";
  return (
    <div className="min-w-0">
      <p className="eyebrow"><Tr>{label}</Tr></p>
      <p className="kpi-value kpi-value-sm mt-2">{value}{unit && <span className="kpi-unit"><Tr>{unit}</Tr></span>}</p>
      {sub && <p className={`mt-1.5 text-xs font-medium ${toneCls}`}>{typeof sub === "string" ? <Tr>{sub}</Tr> : sub}</p>}
    </div>
  );
}

/** Barras horizontales (una serie): etiqueta, barra ≤ 24 px y valor en el extremo. */
export function BarList({
  items,
  format = formatCompactCurrency,
  emptyText = "Sin datos en el periodo.",
}: {
  items: { key: string; label: React.ReactNode; value: number; color?: string; detail?: string }[];
  format?: (v: number) => string;
  emptyText?: string;
}) {
  const uid = useId();
  const max = Math.max(1, ...items.map((i) => i.value));
  if (!items.length) return <p className="py-6 text-center text-sm text-muted">{emptyText}</p>;
  return (
    <AlVer><ul className="space-y-2.5">
      {items.map((item, i) => (
        <li key={item.key} className="group relative grid grid-cols-[minmax(6rem,11rem)_1fr] items-center gap-3"
          tabIndex={item.detail ? 0 : undefined} aria-describedby={item.detail ? `${uid}-${item.key}` : undefined}>
          <span className="truncate text-sm font-medium text-ink-2"><Val>{item.label}</Val></span>
          <span className="flex items-center gap-2">
            <span
              className="chart-crece-x h-[18px] rounded-r-[4px] transition-opacity group-hover:opacity-80"
              style={{ width: `${Math.max(item.value > 0 ? 1.5 : 0, (item.value / max) * 82)}%`, background: item.color ?? "var(--brand)", "--i": i } as React.CSSProperties}
            />
            <span className="num whitespace-nowrap text-xs font-semibold text-ink">{format(item.value)}</span>
          </span>
          {item.detail && (
            <span role="tooltip" id={`${uid}-${item.key}`} className="pointer-events-none absolute bottom-full left-0 z-10 mb-1 hidden w-max max-w-full rounded-md bg-ink px-2 py-1 text-xs font-semibold text-[var(--surface)] shadow group-hover:block group-focus:block sm:left-40 sm:max-w-none">
              {item.detail}
            </span>
          )}
        </li>
      ))}
    </ul></AlVer>
  );
}

// Tope ajustado al dato, para que las diferencias entre meses se alcancen a ver.
function niceMax(v: number) {
  return v <= 0 ? 1 : niceScale(v).max;
}

/** Columnas por mes (una serie) con eje Y redondeado, tooltip y tabla de datos. */
export function MonthlyColumns({ data }: { data: { month: string; won_amount: number; won_count: number; created_amount: number }[] }) {
  const uid = useId();
  const max = niceMax(Math.max(0, ...data.map((d) => Number(d.won_amount))));
  const ticks = [max, max / 2, 0];
  return (
    <AlVer>
      <div className="flex gap-2">
        <div className="flex h-48 flex-col justify-between pb-5 text-right text-[0.72rem] text-muted num">
          {ticks.map((t) => <span key={t} className="-translate-y-1/2 leading-none">{formatCompactCurrency(t)}</span>)}
        </div>
        <div className="relative h-48 flex-1">
          <div className="absolute inset-x-0 top-0 bottom-5 flex flex-col justify-between" aria-hidden>
            {ticks.map((t) => <span key={t} className="border-t border-line" />)}
          </div>
          <div className="absolute inset-x-0 top-0 bottom-5 flex items-end justify-around gap-[2px]">
            {data.map((d, i) => {
              const h = (Number(d.won_amount) / max) * 100;
              const side = i < 3 ? "left-0" : i >= data.length - 3 ? "right-0" : "left-1/2 -translate-x-1/2";
              return (
                <div key={d.month} tabIndex={0} aria-describedby={`${uid}-${d.month}`} className="group relative flex h-full flex-1 items-end justify-center">
                  <div className="chart-carril" aria-hidden />
                  <div className="chart-crece-y relative w-full max-w-6 rounded-t-[4px] bg-brand transition-opacity group-hover:opacity-80" style={{ height: `${h}%`, "--i": i } as React.CSSProperties} />
                  <div role="tooltip" id={`${uid}-${d.month}`} className={`pointer-events-none absolute bottom-full z-10 mb-1 hidden w-max max-w-[70vw] rounded-md bg-ink px-2 py-1 text-xs font-semibold text-[var(--surface)] shadow group-hover:block group-focus:block ${side}`}>
                    <Fmt month={d.month} />: {formatCurrency(d.won_amount)} · {d.won_count} {plural(d.won_count, "ganada", "ganadas")}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="absolute inset-x-0 bottom-0 flex justify-around text-[0.72rem] text-muted">
            {/* En el celular no caben 12 meses legibles: se rotula uno sí y uno no (la tabla y el detalle los tienen todos). */}
            {data.map((d, i) => <span key={d.month} className={`flex-1 text-center ${i % 2 && data.length > 6 ? "max-sm:invisible" : ""}`}><Fmt month={d.month} /></span>)}
          </div>
        </div>
      </div>
      <details className="group/tabla mt-3 text-sm">
        <summary className="toque inline-flex cursor-pointer list-none items-center gap-1 text-xs font-semibold text-muted [&::-webkit-details-marker]:hidden">
          <ChevronRight size={14} aria-hidden="true" className="transition-transform group-open/tabla:rotate-90" />
          <Tr>Ver datos en tabla</Tr>
        </summary>
        <table className="table mt-2">
          <thead><tr><th><Tr>Mes</Tr></th><th className="text-right"><Tr>Ganado</Tr></th><th className="text-right"><Tr>N.º ganadas</Tr></th><th className="text-right"><Tr>Pipeline creado</Tr></th></tr></thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.month}>
                <td><Fmt month={d.month} /></td>
                <td className="num text-right">{formatCurrency(d.won_amount)}</td>
                <td className="num text-right">{d.won_count}</td>
                <td className="num text-right">{formatCurrency(d.created_amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </AlVer>
  );
}

/** Embudo: una barra centrada por etapa, ancho proporcional al valor. En el celular la barra baja a su propia línea. */
export function Funnel({ stages, links }: {
  stages: { id: string; name: string; color: string; category: string; count: number; amount: number; probability: number }[];
  /** Por etapa, a dónde lleva tocarla (la lista de oportunidades con ese filtro). */
  links?: Record<string, string>;
}) {
  const uid = useId();
  const max = Math.max(1, ...stages.map((s) => Number(s.amount)));
  if (!stages.length) return <p className="py-6 text-center text-sm text-muted"><Tr>Sin etapas.</Tr></p>;
  return (
    <AlVer><ol className="space-y-2">
      {stages.map((s, i) => {
        const w = Math.max(6, (Number(s.amount) / max) * 100);
        return (
          <li key={s.id} tabIndex={links?.[s.id] ? undefined : 0} aria-describedby={`${uid}-${s.id}`}
            className={`group relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[minmax(6rem,10rem)_1fr_auto] ${links?.[s.id] ? "embudo-enlace" : ""}`}>
            {links?.[s.id]
              ? <Link href={links[s.id]} aria-describedby={`${uid}-${s.id}`} className="truncate text-sm font-medium text-ink-2 no-underline after:absolute after:inset-[-0.25rem_-0.5rem] after:rounded-lg"><Val>{s.name}</Val></Link>
              : <span className="truncate text-sm font-medium text-ink-2"><Val>{s.name}</Val></span>}
            <span className="order-last col-span-2 flex justify-center sm:order-none sm:col-span-1">
              <span className="chart-crece-centro h-6 rounded-[4px] transition-opacity group-hover:opacity-80"
                style={{ width: `${w}%`, background: s.category === "won" ? "var(--success)" : s.color, "--i": i } as React.CSSProperties} />
            </span>
            <span className="text-right text-xs sm:w-28">
              <span className="num block font-semibold text-ink">{formatCompactCurrency(s.amount)}</span>
              <span className="text-muted">{s.count} {s.count === 1 ? "oportunidad" : "oportunidades"}</span>
            </span>
            <span role="tooltip" id={`${uid}-${s.id}`} className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden w-max max-w-full -translate-x-1/2 rounded-md bg-ink px-2 py-1 text-xs font-semibold text-[var(--surface)] shadow group-hover:block group-focus:block group-focus-within:block">
              {s.name}: {formatCurrency(s.amount)} · probabilidad {s.probability}%
            </span>
          </li>
        );
      })}
    </ol></AlVer>
  );
}

/** Media móvil centrada de 3 puntos sobre los primeros `n` valores (en los extremos, de 2). */
function movingAverage(values: number[], n: number): number[] | null {
  if (n < 3) return null;
  return Array.from({ length: n }, (_, i) => {
    const w = values.slice(Math.max(0, i - 1), Math.min(n, i + 2));
    return w.reduce((a, b) => a + b, 0) / w.length;
  });
}

/** Curva suave (Catmull-Rom a Bézier) que pasa por los puntos dados. */
function smoothPath(pts: [number, number][]) {
  let d = `M ${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2;
    d += ` C ${p1[0] + (p2[0] - p0[0]) / 6} ${p1[1] + (p2[1] - p0[1]) / 6}, ${p2[0] - (p3[0] - p1[0]) / 6} ${p2[1] - (p3[1] - p1[1]) / 6}, ${p2[0]} ${p2[1]}`;
  }
  return d;
}

/**
 * Columnas con eje redondeado y tooltip. Con `barLabel`, cada columna lleva su cifra encima. Con `trend`, dibuja
 * encima la media móvil de 3 meses (sube y baja con la serie), la línea del promedio, y marca los picos y los valles:
 * las columnas a más de una desviación estándar del promedio. `trend.skipLast` deja fuera del cálculo la última
 * columna (un mes en curso, todavía incompleto).
 */
export function ColumnChart({ items, format, trend, barLabel, picked, onPick, pickHint }: {
  items: { key: string; label: string; value: number }[]; format: (v: number) => string;
  trend?: { label: string; average: string; skipLast?: boolean }; barLabel?: (v: number) => string;
  /** Con `onPick`, cada columna es un botón que elige su clave (para filtrar otros tableros); lo no elegido se atenúa. */
  picked?: string[]; onPick?: (key: string) => void; pickHint?: string;
}) {
  const top = Math.max(0, ...items.map((i) => i.value));
  // Con cifra encima de cada columna se deja aire arriba para la de la más alta.
  const max = niceMax(barLabel ? top * 1.1 : top);
  const n = items.length - (trend?.skipLast ? 1 : 0);
  const values = items.map((i) => i.value);
  const line = trend ? movingAverage(values, n) : null;
  const mean = line ? values.slice(0, n).reduce((a, b) => a + b, 0) / n : 0;
  const sd = line ? Math.sqrt(values.slice(0, n).reduce((a, v) => a + (v - mean) ** 2, 0) / n) : 0;
  // Pico o valle: a más de una desviación estándar del promedio (con cuatro meses o más para que diga algo).
  const mark = (v: number, i: number) => (!line || n < 4 || i >= n || sd <= 0 ? null : v > mean + sd ? "peak" : v < mean - sd ? "valley" : null);
  const y = (v: number) => 100 - (Math.min(max, Math.max(0, v)) / max) * 100;
  const ticks = [max, max / 2, 0];
  if (!items.length) return <p className="py-6 text-center text-sm text-muted"><Tr>Sin datos.</Tr></p>;
  return (
    <AlVer className="flex gap-2">
      <div className="num flex h-56 flex-col justify-between pb-10 text-right text-[0.72rem] text-muted">
        {ticks.map((t) => <span key={t} className="-translate-y-1/2 leading-none">{format(t)}</span>)}
      </div>
      <div className="relative h-56 flex-1 overflow-x-auto">
        <div className="absolute inset-x-0 top-0 bottom-10 flex flex-col justify-between" aria-hidden>
          {ticks.map((t) => <span key={t} className="border-t border-line" />)}
        </div>
        <div className="absolute inset-x-0 top-0 bottom-10 flex items-end justify-around gap-[2px]">
          {items.map((d, i) => {
            const m = mark(d.value, i);
            const on = picked?.includes(d.key) ?? false;
            const Col = onPick ? "button" : "div";
            return (
              <Col key={d.key} className={`group relative flex h-full flex-1 items-end justify-center transition-opacity ${onPick ? "cursor-pointer rounded-xl" : ""} ${picked?.length && !on ? "opacity-40" : ""}`} data-marca={m ?? undefined}
                data-parcial={trend?.skipLast && i === items.length - 1 ? "" : undefined}
                {...(onPick ? { type: "button" as const, "aria-pressed": on, "aria-label": `${d.label}: ${format(d.value)}`, title: pickHint, onClick: () => onPick(d.key) } : {})}>
                <div className="chart-carril" aria-hidden />
                <div className="chart-crece-y relative w-full max-w-6 rounded-t-[4px] bg-brand transition-opacity group-hover:opacity-80" style={{ height: `${(d.value / max) * 100}%`, "--i": i } as React.CSSProperties} />
                {barLabel && d.value > 0 && (
                  <span className={`num pointer-events-none absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-[0.62rem] font-semibold leading-none sm:text-[0.7rem] ${m === "peak" ? "text-success" : m === "valley" ? "text-danger" : "text-ink-2"}`}
                    style={{ bottom: `calc(${(d.value / max) * 100}% + 3px)` }} data-testid="cifra-columna">{barLabel(d.value)}</span>
                )}
                {/* En las columnas de los extremos el aviso se alinea al borde: centrado se salía y aparecía una barra para desplazar. */}
                <div role="tooltip" className={`pointer-events-none absolute bottom-full z-10 mb-1 hidden whitespace-nowrap rounded-md bg-ink px-2 py-1 text-xs font-medium text-[var(--surface)] shadow group-hover:block ${i < 2 && i < items.length / 2 ? "left-0" : i >= items.length - 2 && i >= items.length / 2 ? "right-0" : "left-1/2 -translate-x-1/2"}`}>
                  {d.label}: {format(d.value)}
                </div>
              </Col>
            );
          })}
        </div>
        {line && (
          // La curva pasa por el centro de cada columna, sobre la misma escala del eje.
          <svg className="chart-tendencia pointer-events-none absolute inset-x-0 top-0 bottom-10 h-[calc(100%-2.5rem)] w-full" viewBox="0 0 100 100" preserveAspectRatio="none" role="img"
            aria-label={`${trend!.label}: ${line.map((v) => format(v)).join(", ")}. ${trend!.average}: ${format(mean)}`}>
            <line className="chart-promedio" x1={0} x2={100} y1={y(mean)} y2={y(mean)} vectorEffect="non-scaling-stroke" />
            <path d={smoothPath(line.map((v, i) => [((i + 0.5) / items.length) * 100, y(v)]))} fill="none" vectorEffect="non-scaling-stroke" />
          </svg>
        )}
        <div className="absolute inset-x-0 bottom-0 flex h-10 justify-around text-[0.72rem] text-muted">
          {items.map((d) => <span key={d.key} className="line-clamp-2 flex-1 px-0.5 pt-1 text-center leading-tight"><Val>{d.label}</Val></span>)}
        </div>
      </div>
    </AlVer>
  );
}
