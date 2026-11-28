"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n/client";
import { DEFAULT_VIEW, HOME_LL } from "./globe-countries";

export type GlobePoint = {
  key: string; norm: string; rank: number; value: number; share: string;
  /** Longitud, latitud y ancho (en grados) del acercamiento; nulos si el país no está ubicado. */
  lon: number | null; lat: number | null; span: number;
};

// Colores propios del panel (centro de control): líneas de luz azul sobre navy y el origen en oliva.
const C = { line: "111,180,224", glow: "127,208,255", text: "#f2f9ff", soft: "#9cbbd0", home: "197,213,154" };
const RAD = Math.PI / 180;
/** Hacia dónde sale la etiqueta de cada país en la vista general (en píxeles de un globo de 660). */
const LABEL_OFFSET: Record<string, [number, number]> = {
  "estados unidos": [46, -40], canada: [44, -22], mexico: [-60, 24], guatemala: [-92, -24], "el salvador": [-70, 10], honduras: [70, -72],
  "costa rica": [-98, 66], panama: [-86, 50], ecuador: [-76, 44], jamaica: [64, -66], "puerto rico": [90, -34], "republica dominicana": [98, -64],
  venezuela: [92, 26], guyana: [86, 6], suriname: [90, 28], "trinidad y tobago": [98, -10], aruba: [100, -48], peru: [-82, 14], bolivia: [72, 12],
  brasil: [70, 0], chile: [-72, 4], argentina: [70, 14], cuba: [72, -46],
};

type Vecs = Float32Array;
type Geo = { coasts: Vecs[]; home: Vecs[]; dots: Vecs; homeDots: Vecs; grid: Vecs[] };
type View = { lon: number; lat: number; k: number };

/** Vector unitario de una longitud y latitud (x hacia el este, y hacia el norte, z hacia quien mira). */
const unit = (lon: number, lat: number): [number, number, number] => {
  const l = lon * RAD, p = lat * RAD;
  return [Math.cos(p) * Math.sin(l), Math.sin(p), Math.cos(p) * Math.cos(l)];
};
const toVecs = (flat: number[]): Vecs => {
  const out = new Float32Array((flat.length / 2) * 3);
  for (let i = 0, j = 0; i < flat.length; i += 2, j += 3) {
    const [x, y, z] = unit(flat[i] / 10, flat[i + 1] / 10);
    out[j] = x; out[j + 1] = y; out[j + 2] = z;
  }
  return out;
};
/** Retícula: meridianos y paralelos cada 15°. */
const buildGrid = (): Vecs[] => {
  const lines: Vecs[] = [];
  for (let lon = -180; lon < 180; lon += 15) {
    const flat: number[] = [];
    for (let lat = -90; lat <= 90; lat += 3) flat.push(lon * 10, lat * 10);
    lines.push(toVecs(flat));
  }
  for (let lat = -75; lat <= 75; lat += 15) {
    const flat: number[] = [];
    for (let lon = -180; lon <= 180; lon += 3) flat.push(lon * 10, lat * 10);
    lines.push(toVecs(flat));
  }
  return lines;
};

/** Proyección ortográfica con el globo girado a `view`: devuelve una función de vector a pantalla. */
function projector(view: View, size: number) {
  const sl = Math.sin(view.lon * RAD), cl = Math.cos(view.lon * RAD), sp = Math.sin(view.lat * RAD), cp = Math.cos(view.lat * RAD);
  const r = size * 0.44 * view.k, c = size / 2;
  return (x: number, y: number, z: number, lift = 1): [number, number, number] => {
    const x1 = x * cl - z * sl, z1 = x * sl + z * cl;
    const y2 = y * cp - z1 * sp, z2 = y * sp + z1 * cp;
    return [c + r * lift * x1, c - r * lift * y2, z2];
  };
}

function drawGlobe(ctx: CanvasRenderingContext2D, size: number, view: View, geo: Geo | null, arcs: [number, number, number][]) {
  const c = size / 2, r = size * 0.44 * view.k;
  const P = projector(view, size);
  ctx.clearRect(0, 0, size, size);
  // Atmósfera y esfera.
  if (view.k < 1.5) {
    const atm = ctx.createRadialGradient(c, c, r * 0.9, c, c, r * 1.12);
    atm.addColorStop(0, `rgba(${C.glow},0)`); atm.addColorStop(0.5, `rgba(${C.glow},0.2)`); atm.addColorStop(1, `rgba(${C.glow},0)`);
    ctx.fillStyle = atm; ctx.beginPath(); ctx.arc(c, c, r * 1.12, 0, Math.PI * 2); ctx.fill();
  }
  const body = ctx.createRadialGradient(c - r * 0.3, c - r * 0.4, r * 0.05, c, c, r);
  body.addColorStop(0, "#1b4466"); body.addColorStop(0.55, "#0c2238"); body.addColorStop(1, "#050d16");
  ctx.fillStyle = body; ctx.beginPath(); ctx.arc(c, c, r, 0, Math.PI * 2); ctx.fill();
  ctx.save(); ctx.beginPath(); ctx.arc(c, c, r, 0, Math.PI * 2); ctx.clip();
  const lines = (list: Vecs[], color: string, width: number) => {
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineJoin = "round"; ctx.beginPath();
    for (const v of list) {
      let pen = false;
      for (let i = 0; i < v.length; i += 3) {
        const [x, y, z] = P(v[i], v[i + 1], v[i + 2]);
        if (z <= 0.01) { pen = false; continue; }
        if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; }
      }
    }
    ctx.stroke();
  };
  const dots = (v: Vecs, rgb: string) => {
    const grow = Math.min(1.9, view.k ** 0.45) * (size / 660);
    for (let i = 0; i < v.length; i += 3) {
      const [x, y, z] = P(v[i], v[i + 1], v[i + 2]);
      if (z <= 0.05 || x < -4 || y < -4 || x > size + 4 || y > size + 4) continue;
      ctx.fillStyle = `rgba(${rgb},${(0.25 + 0.6 * z).toFixed(2)})`;
      ctx.beginPath(); ctx.arc(x, y, (0.55 + 0.75 * z) * grow, 0, Math.PI * 2); ctx.fill();
    }
  };
  if (geo) {
    lines(geo.grid, `rgba(${C.line},0.13)`, 0.5);
    dots(geo.dots, C.line);
    dots(geo.homeDots, C.home);
    lines(geo.coasts, `rgba(${C.line},0.5)`, 0.7);
    lines(geo.home, `rgba(${C.home},0.85)`, 0.9);
  }
  // Sombra del lado opuesto a la luz, para que se lea como esfera.
  if (view.k < 1.8) {
    const shade = ctx.createRadialGradient(c + r * 0.4, c + r * 0.45, r * 0.3, c + r * 0.2, c + r * 0.25, r * 1.25);
    shade.addColorStop(0.55, "rgba(0,0,0,0)"); shade.addColorStop(1, "rgba(0,0,0,0.55)");
    ctx.fillStyle = shade; ctx.fillRect(0, 0, size, size);
  }
  ctx.restore();
  ctx.strokeStyle = `rgba(${C.glow},0.45)`; ctx.lineWidth = 0.9; ctx.beginPath(); ctx.arc(c, c, r, 0, Math.PI * 2); ctx.stroke();
  if (view.k < 1.3) {
    ctx.setLineDash([2, 5]); ctx.strokeStyle = `rgba(${C.glow},0.16)`; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.arc(c, c, r * 1.05, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([14, 40]); ctx.strokeStyle = `rgba(${C.glow},0.1)`; ctx.beginPath(); ctx.arc(c, c, r * 1.085, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }
  // Del origen a los principales destinos: arcos de círculo máximo, levantados sobre la superficie.
  const h = unit(HOME_LL[0], HOME_LL[1]);
  ctx.setLineDash([2, 3]); ctx.strokeStyle = `rgba(${C.home},${view.k > 1.3 ? 0.22 : 0.5})`; ctx.lineWidth = 0.9;
  for (const p of arcs) {
    const omega = Math.acos(Math.max(-1, Math.min(1, h[0] * p[0] + h[1] * p[1] + h[2] * p[2])));
    if (omega < 0.01) continue;
    ctx.beginPath();
    let pen = false;
    for (let s = 0; s <= 24; s++) {
      const t = s / 24, a = Math.sin((1 - t) * omega) / Math.sin(omega), b = Math.sin(t * omega) / Math.sin(omega);
      const [x, y, z] = P(a * h[0] + b * p[0], a * h[1] + b * p[1], a * h[2] + b * p[2], 1 + 0.16 * Math.sin(Math.PI * t) * Math.min(1, omega / 0.5));
      if (z <= -0.05) { pen = false; continue; }
      if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; }
    }
    ctx.stroke();
  }
  ctx.setLineDash([]);
  const [hx, hy, hz] = P(h[0], h[1], h[2]);
  if (hz > 0) {
    ctx.shadowColor = "#a7b77a"; ctx.shadowBlur = 8; ctx.fillStyle = `rgb(${C.home})`;
    ctx.beginPath(); ctx.arc(hx, hy, 3, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
  }
}

const shortest = (from: number, to: number) => from + ((((to - from) % 360) + 540) % 360) - 180;

/**
 * La Tierra como esfera, con América al frente: un punto por país donde se vende. Se arrastra para girarla (al
 * soltarla vuelve despacio a América) y, al elegir un país, gira y se acerca hasta dejarlo al centro. En reposo se
 * mece apenas; se detiene al acercar el cursor, y no se mueve si la persona pidió menos movimiento.
 */
export function SalesGlobe({ points, total, selected, onSelect }: {
  points: GlobePoint[]; total: number; selected: string | null; onSelect: (key: string | null) => void;
}) {
  const t = useT();
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const geo = useRef<Geo | null>(null);
  const view = useRef<View>({ lon: DEFAULT_VIEW[0], lat: DEFAULT_VIEW[1], k: 1 });
  const drag = useRef<{ x: number; y: number; moved: number } | null>(null);
  const hovered = useRef(false);
  const lastTouch = useRef(-1e9);
  const [size, setSize] = useState(660);
  const [shown, setShown] = useState<View>({ lon: DEFAULT_VIEW[0], lat: DEFAULT_VIEW[1], k: 1 });
  const [hover, setHover] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  // Lo que cambia sin volver a montar el ciclo de animación.
  const live = useRef({ points, total, selected, size });
  useEffect(() => { live.current = { points, total, selected, size }; });

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setSize(Math.max(240, Math.round(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Los contornos pesan: se cargan aparte, cuando el globo ya está en pantalla.
  useEffect(() => {
    let alive = true;
    import("./globe-data").then((d) => {
      if (!alive) return;
      geo.current = { coasts: d.COASTS.map(toVecs), home: d.HOME_COASTS.map(toVecs), dots: toVecs(d.LAND_DOTS), homeDots: toVecs(d.HOME_DOTS), grid: buildGrid() };
      lastTouch.current = -1e9;
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0, drawn = "";
    const tick = (now: number) => {
      const { points: pts, selected: sel, size: px } = live.current;
      const v = view.current;
      const target = sel ? pts.find((p) => p.key === sel) : null;
      if (!drag.current) {
        let goal: View | null = null;
        if (target && target.lon !== null && target.lat !== null) goal = { lon: target.lon, lat: target.lat, k: Math.max(1.3, Math.min(3.6, 56 / target.span)) };
        else if (now - lastTouch.current > 2600) {
          // En reposo: América al frente, meciéndose apenas (si no se pidió menos movimiento ni está el cursor encima).
          const sway = reduce || hovered.current ? 0 : 5 * Math.sin((now / 18000) * Math.PI * 2);
          goal = { lon: DEFAULT_VIEW[0] + sway, lat: DEFAULT_VIEW[1], k: 1 };
        }
        if (goal) {
          const ease = reduce ? 1 : 0.075;
          v.lon = v.lon + (shortest(v.lon, goal.lon) - v.lon) * ease;
          v.lat += (goal.lat - v.lat) * ease;
          v.k += (goal.k - v.k) * ease;
        }
      }
      const key = `${v.lon.toFixed(2)}/${v.lat.toFixed(2)}/${v.k.toFixed(3)}/${px}/${geo.current ? 1 : 0}/${pts.length}`;
      if (key !== drawn) {
        drawn = key;
        const el = canvas.current;
        const ctx = el?.getContext("2d");
        if (el && ctx) {
          const dpr = Math.min(2, window.devicePixelRatio || 1);
          if (el.width !== Math.round(px * dpr)) { el.width = Math.round(px * dpr); el.height = Math.round(px * dpr); }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          const arcs = pts.filter((p) => p.lon !== null).slice(0, 7).map((p) => unit(p.lon!, p.lat!));
          drawGlobe(ctx, px, v, geo.current, arcs);
        }
        setShown({ ...v });
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  const s = size / 660;
  const P = projector(shown, size);
  const zoomed = shown.k > 1.25;
  const atHome = Math.abs(shortest(DEFAULT_VIEW[0], shown.lon) - DEFAULT_VIEW[0]) < 9 && Math.abs(shown.lat - DEFAULT_VIEW[1]) < 8;
  const located = points.filter((p) => p.lon !== null);
  const labelled = new Set(located.slice(0, size < 480 ? 3 : 7).map((p) => p.key));
  const degPerPx = 1 / (size * 0.44 * shown.k * RAD);

  return (
    <div ref={wrap} role="group" aria-label={t("Mapa de ventas por país")} tabIndex={0} data-zoom={shown.k.toFixed(2)}
      className={`relative aspect-square w-full max-w-[42rem] touch-none select-none justify-self-center overflow-hidden rounded-2xl outline-none focus-visible:ring-1 focus-visible:ring-[#7fd0ff] ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
      title={t("Arrastra para girar el globo")}
      onPointerEnter={() => { hovered.current = true; }} onPointerLeave={() => { hovered.current = false; }}
      onPointerDown={(e) => {
        if ((e.target as Element).closest("[data-punto]")) return;
        drag.current = { x: e.clientX, y: e.clientY, moved: 0 };
        setDragging(true);
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x, dy = e.clientY - d.y;
        d.x = e.clientX; d.y = e.clientY; d.moved += Math.abs(dx) + Math.abs(dy);
        view.current.lon -= dx * degPerPx;
        view.current.lat = Math.max(-70, Math.min(70, view.current.lat + dy * degPerPx));
      }}
      onPointerUp={(e) => {
        if (!drag.current) return;
        // Si giró el globo con un país elegido, ese país deja de estar elegido: manda la mano.
        if (drag.current.moved > 6 && selected) onSelect(null);
        drag.current = null; setDragging(false); lastTouch.current = performance.now();
        e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onPointerCancel={() => { drag.current = null; setDragging(false); }}
      onKeyDown={(e) => {
        const step = e.key === "ArrowLeft" ? [-8, 0] : e.key === "ArrowRight" ? [8, 0] : e.key === "ArrowUp" ? [0, 6] : e.key === "ArrowDown" ? [0, -6] : null;
        if (step && e.target === e.currentTarget) {
          e.preventDefault();
          if (selected) onSelect(null);
          view.current.lon += step[0]; view.current.lat = Math.max(-70, Math.min(70, view.current.lat + step[1]));
          lastTouch.current = performance.now();
        } else if (e.key === "Escape" && selected) onSelect(null);
      }}>
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" style={{ width: size, height: size }} aria-hidden />
      <svg viewBox={`0 0 ${size} ${size}`} className="pointer-events-none absolute inset-0 h-full w-full">
        {located.map((c) => {
          const [ux, uy, uz] = unit(c.lon!, c.lat!);
          const [x, y, z] = P(ux, uy, uz);
          if (z <= 0.04 || x < -30 || y < -30 || x > size + 30 || y > size + 30) return null;
          const r = (2.6 + Math.sqrt(Math.max(0, c.value) / Math.max(1, total)) * 9) * Math.max(0.8, s) * Math.min(1.5, shown.k ** 0.3);
          const on = selected === c.key;
          const [ox, oy] = (LABEL_OFFSET[c.norm] ?? [44, -26]).map((v) => v * Math.max(0.62, s));
          const right = ox > 0;
          const overview = !zoomed && atHome && !dragging && (labelled.has(c.key) || hover === c.key);
          const beside = (zoomed || !atHome || dragging) && (zoomed || hover === c.key || on);
          return (
            <g key={c.key}>
              <g data-punto role="button" tabIndex={0} aria-label={`${c.key}, ${c.share}`} aria-pressed={on} className="pointer-events-auto cursor-pointer outline-none"
                onClick={() => onSelect(on ? null : c.key)} onMouseEnter={() => setHover(c.key)} onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(c.key)} onBlur={() => setHover(null)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); onSelect(on ? null : c.key); } }}>
                <circle cx={x} cy={y} r={r * 2.1} fill={`rgb(${C.glow})`} fillOpacity="0.16" className="mapa-pulso" style={{ "--i": c.rank } as React.CSSProperties} />
                <circle cx={x} cy={y} r={r} fill="none" stroke={`rgb(${C.glow})`} strokeOpacity={on || hover === c.key ? 1 : 0.8} strokeWidth="0.9" />
                <circle cx={x} cy={y} r="2.2" fill="#eaf7ff" style={{ filter: `drop-shadow(0 0 4px rgb(${C.glow}))` }} />
                {on && <circle cx={x} cy={y} r={r + 7} fill="none" stroke="#eaf7ff" strokeWidth="0.7" strokeDasharray="2 2.6" />}
                {/* Área de toque amplia, para el dedo. */}
                <circle cx={x} cy={y} r={Math.max(r * 1.6, 12)} fill="transparent" />
              </g>
              {overview && (
                <g aria-hidden="true">
                  <path d={`M${x},${y} L${x + ox},${y + oy} h${right ? 12 : -12}`} fill="none" stroke={`rgb(${C.glow})`} strokeOpacity="0.6" strokeWidth="0.7" />
                  <text x={x + ox + (right ? 18 : -18)} y={y + oy - 2} textAnchor={right ? "start" : "end"} fill={C.text} fontSize={Math.max(11, 13 * s)} fontWeight="600">{c.share}</text>
                  <text x={x + ox + (right ? 18 : -18)} y={y + oy + 11} textAnchor={right ? "start" : "end"} fill={C.soft} fontSize={Math.max(7, 7.5 * s)} letterSpacing="0.14em">{c.key.toUpperCase()}</text>
                </g>
              )}
              {beside && (
                <text aria-hidden="true" x={x + r + 6} y={y + 3.5} fill={on ? C.text : C.soft} fontSize="10" fontWeight={on ? 600 : 400} letterSpacing="0.1em">
                  {c.key.toUpperCase()} · {c.share}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
