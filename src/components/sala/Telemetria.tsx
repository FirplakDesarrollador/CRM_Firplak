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

/** Ficha de telemetría: rótulo, cifra grande, una línea de contexto y, si hay serie, su tendencia. */
export function Ficha({ label, children, sub, series, tone }: { label: string; children: React.ReactNode; sub?: React.ReactNode; series?: number[]; tone?: string }) {
  return (
    <div className="sala-ficha">
      <p className="sala-mono">{label}</p>
      <p className="cifra">{children}</p>
      {sub && <p className="text-xs text-ink-2">{sub}</p>}
      {series && <Chispa values={series} tone={tone} />}
    </div>
  );
}
