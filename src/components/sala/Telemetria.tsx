"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Cifra que cuenta desde el valor anterior hasta el nuevo (al abrir, desde cero): así se ve qué cambió al filtrar.
 * Con «menos movimiento» muestra el valor de una vez. El texto para lectores de pantalla es siempre el valor final.
 */
export function Cuenta({ value, format }: { value: number; format: (v: number) => string }) {
  const [shown, setShown] = useState(value);
  const from = useRef(0);
  useEffect(() => {
    const start = from.current, delta = value - start;
    if (!delta || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { from.current = value; setShown(value); return; }
    let frame = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / 800);
      const v = start + delta * (1 - Math.pow(1 - p, 3));
      from.current = v;
      setShown(p === 1 ? value : v);
      if (p < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <span className="num" aria-label={format(value)}><span aria-hidden>{format(shown)}</span></span>;
}

/** Línea de tendencia mínima, sin ejes: la forma de la serie y su último punto. */
export function Chispa({ values, tone = "var(--ice)" }: { values: number[]; tone?: string }) {
  if (values.length < 2) return <svg aria-hidden />;
  const max = Math.max(...values, 1), min = Math.min(...values, 0);
  const pts = values.map((v, i) => [(i / (values.length - 1)) * 100, 27 - ((v - min) / (max - min || 1)) * 24] as const);
  const d = pts.map(([x, y], i) => `${i ? "L" : "M"} ${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden>
      <path d={`${d} L 100 30 L 0 30 Z`} fill={tone} opacity="0.1" />
      {/* Sin «pathLength»: con el trazo que no escala, el navegador mide los guiones en otra unidad y la línea salía a pedazos. */}
      <path className="sala-traza" d={d} fill="none" stroke={tone} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/**
 * Acumulado día a día del periodo contra el de su comparación: dice si a esta fecha se va por encima o por debajo y
 * desde cuándo. La línea del periodo llega hasta hoy; la de comparación (punteada) recorre el periodo completo.
 */
export function Acumulado({ cur, prev, label, tone = "var(--ice)" }: { cur: number[]; prev: number[] | null; label: string; tone?: string }) {
  const n = Math.max(cur.length, prev?.length ?? 0);
  if (!cur.length || n < 2) return <svg aria-hidden />;
  const max = Math.max(cur.at(-1) ?? 0, prev?.at(-1) ?? 0, 1);
  const path = (values: number[]) => values.map((v, i) => `${i ? "L" : "M"} ${((i / (n - 1)) * 100).toFixed(1)} ${(27 - (Math.max(0, v) / max) * 24).toFixed(1)}`).join(" ");
  const d = path(cur), endX = ((cur.length - 1) / (n - 1)) * 100;
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" role="img" aria-label={label} data-testid="acumulado">
      <path d={`${d} L ${endX.toFixed(1)} 30 L 0 30 Z`} fill={tone} opacity="0.1" />
      {prev && prev.length > 1 && <path data-serie="comparacion" d={path(prev)} fill="none" stroke="var(--text-2)" strokeWidth="1.2" strokeDasharray="3 3" strokeLinecap="round" opacity="0.75" vectorEffect="non-scaling-stroke" />}
      <path data-serie="periodo" className="sala-traza" d={d} fill="none" stroke={tone} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Ficha de telemetría: rótulo, cifra grande, una línea de contexto y, si hay serie, su tendencia (o el gráfico propio que se le pase). */
export function Ficha({ label, children, sub, series, tone, chart }: { label: string; children: React.ReactNode; sub?: React.ReactNode; series?: number[]; tone?: string; chart?: React.ReactNode }) {
  return (
    <div className="sala-ficha">
      <p className="sala-mono">{label}</p>
      <p className="cifra">{children}</p>
      {sub && <p className="text-xs text-ink-2">{sub}</p>}
      {chart ?? (series && <Chispa values={series} tone={tone} />)}
    </div>
  );
}
