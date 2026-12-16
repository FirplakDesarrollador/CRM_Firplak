"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n/client";
import { DEFAULT_VIEW, HOME_LL } from "./globe-countries";

export type GlobePoint = {
  key: string; norm: string; rank: number; value: number; share: string;
  /** Longitud, latitud y ancho (en grados) del acercamiento; nulos si el país no está ubicado. */
  lon: number | null; lat: number | null; span: number;
};
/** Una zona comercial de Colombia: los departamentos que la forman y su participación en la venta nacional. */
export type GlobeRegion = { key: string; value: number; share: string; departments: string[] };
/** Colombia en el globo: su participación en la venta total y, al entrar, sus zonas. */
export type GlobeHome = {
  share: string; active: boolean; regions: GlobeRegion[]; selected: string | null;
  onEnter: () => void; onSelect: (key: string | null) => void;
};

/** Nombre de un departamento o de una zona sin tildes, signos ni mayúsculas, para compararlos. */
export const placeKey = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9]+/g, " ").trim().toLowerCase();

/** Encuadre de Colombia al entrar a sus zonas. */
const HOME_VIEW = { lon: -73.4, lat: 4.3, k: 5.1 };
/** El departamento que ancla la etiqueta de su zona (donde está su ciudad principal), y hacia dónde sale la etiqueta. */
const REGION_ANCHORS: [string, [number, number]][] = [
  ["bogota d c", [150, 26]], ["antioquia", [-124, -40]], ["atlantico", [64, -58]], ["valle del cauca", [-96, 122]], ["tolima", [-162, 50]],
  ["caldas", [-152, 10]], ["santander", [124, -30]], ["cordoba", [-110, -70]], ["arauca", [112, -96]], ["amazonas", [70, 40]],
];
type Dept = { key: string; center: [number, number, number]; rings: Vecs[] };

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
type Geo = { coasts: Vecs[]; home: Vecs[]; raw: number[][]; dots: Vecs; dotsLL: number[] };
/** `f`: cuánto se ha corrido el globo hacia el centro del panel ancho (0 a la izquierda, 1 al centro). */
type View = { lon: number; lat: number; k: number; f?: number };
/** El lienzo: su ancho y alto, y dónde queda el centro de la esfera. En el panel ancho no es cuadrado. */
type Frame = { w: number; h: number; cx: number; cy: number; wide: boolean };
/** El país elegido, encendido: su contorno, los puntos de tierra que caen dentro y cuánto se ha encendido (0 a 1). */
type Lit = { ring: Vecs; dots: { x: number; y: number; z: number; w: number }[]; mix: number };
/** En el panel ancho la esfera va a la izquierda (sobre la primera columna) y se corre al centro al elegir un país. */
const frameOf = (w: number, h: number, f: number): Frame => {
  const wide = w > h * 1.25;
  return { w, h, wide, cx: wide ? w * (0.27 + 0.23 * f) : w / 2, cy: wide ? h / 2 + 12 : h / 2 };
};
/** ¿El punto (lon, lat) cae dentro del contorno? Contorno en décimas de grado: [lon, lat, lon, lat, …]. */
const inRing = (ring: number[], lon: number, lat: number) => {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i] / 10, yi = ring[i + 1] / 10, xj = ring[j] / 10, yj = ring[j + 1] / 10;
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
/** El contorno más pequeño que contiene al punto: el del país. */
const ringAt = (rings: number[][], lon: number, lat: number) => {
  let best: number[] | null = null, area = Infinity;
  for (const ring of rings) {
    if (!inRing(ring, lon, lat)) continue;
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (let i = 0; i < ring.length; i += 2) { x0 = Math.min(x0, ring[i]); x1 = Math.max(x1, ring[i]); y0 = Math.min(y0, ring[i + 1]); y1 = Math.max(y1, ring[i + 1]); }
    if ((x1 - x0) * (y1 - y0) < area) { best = ring; area = (x1 - x0) * (y1 - y0); }
  }
  return best;
};

/** Vector unitario de una longitud y latitud (x hacia el este, y hacia el norte, z hacia quien mira). */
const unit = (lon: number, lat: number): [number, number, number] => {
  const l = lon * RAD, p = lat * RAD;
  return [Math.cos(p) * Math.sin(l), Math.sin(p), Math.cos(p) * Math.cos(l)];
};
const toVecs = (flat: number[], per = 10): Vecs => {
  const out = new Float32Array((flat.length / 2) * 3);
  for (let i = 0, j = 0; i < flat.length; i += 2, j += 3) {
    const [x, y, z] = unit(flat[i] / per, flat[i + 1] / per);
    out[j] = x; out[j + 1] = y; out[j + 2] = z;
  }
  return out;
};
/** Proyección ortográfica con el globo girado a `view`: devuelve una función de vector a pantalla. */
function projector(view: View, size: number, cx = size / 2, cy = size / 2) {
  const sl = Math.sin(view.lon * RAD), cl = Math.cos(view.lon * RAD), sp = Math.sin(view.lat * RAD), cp = Math.cos(view.lat * RAD);
  const r = size * 0.44 * view.k;
  return (x: number, y: number, z: number, lift = 1): [number, number, number] => {
    const x1 = x * cl - z * sl, z1 = x * sl + z * cl;
    const y2 = y * cp - z1 * sp, z2 = y * sp + z1 * cp;
    return [cx + r * lift * x1, cy - r * lift * y2, z2];
  };
}

/** Una partícula de la entrada: su sitio en un contorno, de dónde llega (ángulo y distancia) y cuánto se demora en salir. */
type Part = { x: number; y: number; z: number; olive: boolean; a: number; d: number; w: number };
/** La entrada del globo en un instante: opacidad de los contornos y de las marcas, y las partículas (si las hay). */
type Intro = { t: number; coast: number; marks: number; parts: Part[] | null };
// Paralelos y meridianos precalculados para que giren con el mapa.
const graticule = [
  ...Array.from({ length: 18 }, (_, i) => toVecs(Array.from({ length: 61 }, (_, j) => [i * 20, j * 3 - 90]).flat(), 1)),
  ...Array.from({ length: 9 }, (_, i) => toVecs(Array.from({ length: 121 }, (_, j) => [j * 3, i * 20 - 80]).flat(), 1)),
];
const INTRO_SECONDS = 1.1;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const easeOut = (v: number) => 1 - Math.pow(1 - clamp01(v), 3);
/** Azar fijo: la entrada se ve igual cada vez. */
const noise = (i: number) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
/** `n` puntos repartidos por igual a lo largo de los contornos. */
function sampleParts(list: Vecs[], n: number, olive: boolean): Part[] {
  const segs: [number, number, number, number, number, number, number][] = [];
  let total = 0;
  for (const v of list) for (let i = 3; i < v.length; i += 3) {
    const d = Math.acos(Math.max(-1, Math.min(1, v[i - 3] * v[i] + v[i - 2] * v[i + 1] + v[i - 1] * v[i + 2])));
    if (d > 0.0001 && d < 0.5) { segs.push([v[i - 3], v[i - 2], v[i - 1], v[i], v[i + 1], v[i + 2], d]); total += d; }
  }
  const out: Part[] = [];
  if (!total) return out;
  const step = total / n;
  let acc = 0, k = 0, next = step / 2;
  for (const [ax, ay, az, bx, by, bz, d] of segs) {
    while (next <= acc + d) {
      const f = (next - acc) / d, x = ax + (bx - ax) * f, y = ay + (by - ay) * f, z = az + (bz - az) * f, m = Math.hypot(x, y, z);
      out.push({ x: x / m, y: y / m, z: z / m, olive, a: noise(k * 3 + 1) * Math.PI * 2, d: 0.14 + noise(k * 3 + 2) * 0.42, w: noise(k * 3 + 3) });
      next += step; k++;
    }
    acc += d;
  }
  return out;
}

function drawGlobe(ctx: CanvasRenderingContext2D, size: number, view: View, geo: Geo | null, arcs: [number, number, number][], homeDot = true, intro?: Intro, frame: Frame = frameOf(size, size, 0), lit: Lit | null = null) {
  const { w, h: tall0, cx, cy } = frame, r = size * 0.44 * view.k;
  const P = projector(view, size, cx, cy);
  ctx.clearRect(0, 0, w, tall0);
  // Atmósfera y esfera.
  if (view.k < 1.5) {
    const atm = ctx.createRadialGradient(cx, cy, r * 0.9, cx, cy, r * 1.12);
    atm.addColorStop(0, `rgba(${C.glow},0)`); atm.addColorStop(0.46, "rgba(51,157,255,0.52)"); atm.addColorStop(1, `rgba(${C.glow},0)`);
    ctx.fillStyle = atm; ctx.beginPath(); ctx.arc(cx, cy, r * 1.12, 0, Math.PI * 2); ctx.fill();
  }
  const body = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.4, r * 0.05, cx, cy, r);
  body.addColorStop(0, "#204568"); body.addColorStop(0.62, "#0f2a45"); body.addColorStop(0.94, "#061321"); body.addColorStop(1, "#24537b");
  ctx.fillStyle = body; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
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
  if (geo && (!intro || intro.coast > 0)) {
    if (intro) ctx.globalAlpha = intro.coast;
    lines(graticule, "rgba(142,204,255,0.14)", 0.65);
    // El punteado se disipa al acercarse para dejar sitio al detalle del país.
    if (view.k < 2) {
      ctx.fillStyle = `rgba(145,213,255,${0.48 * Math.min(1, 2 - view.k)})`;
      const step = frame.wide ? 3 : 6;
      for (let i = 0; i < geo.dots.length; i += step) {
        const [x, y, z] = P(geo.dots[i], geo.dots[i + 1], geo.dots[i + 2]);
        if (z > 0.1) ctx.fillRect(x, y, 1.1, 1.1);
      }
    }
    lines(geo.coasts, "rgba(150,205,240,0.72)", 0.85);
    lines(geo.home, `rgba(${C.home},0.85)`, 0.9);
    ctx.globalAlpha = 1;
  }
  // En escritorio se ilumina el contorno del país elegido.
  if (frame.wide && geo && (!intro || intro.coast > 0)) {
    if (lit && lit.mix > 0.01) {
      const v = lit.ring;
      ctx.beginPath();
      for (let i = 0; i < v.length; i += 3) { const [x, y] = P(v[i], v[i + 1], v[i + 2]); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
      ctx.closePath();
      ctx.fillStyle = `rgba(${C.glow},${0.1 * lit.mix})`; ctx.fill();
      ctx.shadowColor = `rgba(${C.glow},0.9)`; ctx.shadowBlur = 16 * lit.mix;
      ctx.strokeStyle = `rgba(190,232,255,${0.95 * lit.mix})`; ctx.lineWidth = 1.5; ctx.lineJoin = "round"; ctx.stroke(); ctx.shadowBlur = 0;
    }
  }
  // Sombra del lado opuesto a la luz, para que se lea como esfera.
  if (view.k < 1.8) {
    const shade = ctx.createRadialGradient(cx + r * 0.4, cy + r * 0.45, r * 0.3, cx + r * 0.2, cy + r * 0.25, r * 1.25);
    shade.addColorStop(0.55, "rgba(0,0,0,0)"); shade.addColorStop(1, "rgba(0,0,0,0.55)");
    ctx.fillStyle = shade; ctx.fillRect(0, 0, w, tall0);
  }
  ctx.restore();
  ctx.strokeStyle = "rgba(179,229,255,0.78)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
  if (view.k < 1.3) {
    ctx.setLineDash([1, 6]); ctx.strokeStyle = `rgba(${C.glow},0.42)`; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.arc(cx, cy, r * 1.05, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([14, 40]); ctx.strokeStyle = `rgba(${C.glow},0.1)`; ctx.beginPath(); ctx.arc(cx, cy, r * 1.085, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }
  // Entrada: las partículas llegan dispersas y se acomodan sobre los contornos; al final se funden con ellos.
  if (intro?.parts && intro.coast < 1) {
    const px = Math.max(1.1, size / 420);
    for (const olive of [false, true]) {
      ctx.fillStyle = olive ? `rgb(${C.home})` : "rgb(170,218,246)";
      for (const p of intro.parts) {
        if (p.olive !== olive) continue;
        const [tx, ty, z] = P(p.x, p.y, p.z);
        if (z <= 0.01) continue;
        const q = clamp01((intro.t - p.w * 0.16) / 0.55), d = p.d * size * (1 - easeOut(q));
        ctx.globalAlpha = (0.12 + 0.78 * q) * (1 - intro.coast);
        ctx.fillRect(tx + Math.cos(p.a) * d - px / 2, ty + Math.sin(p.a) * d - px / 2, px, px);
      }
    }
    ctx.globalAlpha = 1;
  }
  if (intro && intro.marks <= 0) return;
  if (intro) ctx.globalAlpha = intro.marks;
  // Del origen a los principales destinos: arcos de círculo máximo, levantados sobre la superficie.
  const h = unit(HOME_LL[0], HOME_LL[1]);
  ctx.strokeStyle = `rgba(${C.glow},${view.k > 1.3 ? 0.42 : 0.74})`; ctx.lineWidth = 1.1;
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
  if (hz > 0 && homeDot) {
    ctx.shadowColor = "#a7b77a"; ctx.shadowBlur = 8; ctx.fillStyle = `rgb(${C.home})`;
    ctx.beginPath(); ctx.arc(hx, hy, 3, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
  }
  ctx.globalAlpha = 1;
}

const shortest = (from: number, to: number) => from + ((((to - from) % 360) + 540) % 360) - 180;

/**
 * La Tierra como esfera, con América al frente: un punto por país donde se vende. Se arrastra para girarla (al
 * soltarla vuelve despacio a América) y, al elegir un país, gira y se acerca hasta dejarlo al centro. En reposo se
 * mece apenas; se detiene al acercar el cursor, y no se mueve si la persona pidió menos movimiento.
 * Con `home`, Colombia también se puede tocar: el globo se acerca y la muestra por zonas comerciales.
 */
export function SalesGlobe({ points, total, selected, onSelect, home, focus = false, restart = 0 }: {
  points: GlobePoint[]; total: number; selected: string | null; onSelect: (key: string | null) => void; home?: GlobeHome;
  /** En pantallas anchas el globo llena todo el panel; con `focus` (hay un país o una zona elegidos) se corre al centro. */
  focus?: boolean;
  /** Al cambiar, el globo suelta el acercamiento hecho a mano y vuelve a su vista general. */
  restart?: number;
}) {
  const t = useT();
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const geo = useRef<Geo | null>(null);
  const view = useRef<View>({ lon: DEFAULT_VIEW[0], lat: DEFAULT_VIEW[1], k: 1 });
  const drag = useRef<{ x: number; y: number; moved: number } | null>(null);
  const hovered = useRef(false);
  const lastTouch = useRef(-1e9);
  // Acercamiento a mano (rueda, trackpad o pellizco): mientras dure, el globo se queda donde lo dejó la persona.
  // Vale para el país elegido (o Colombia) del momento: al elegir otro, manda la selección.
  const manual = useRef<string | null>(null);
  const [handZoom, setHandZoom] = useState<string | null>(null);
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; k: number } | null>(null);
  const [box, setBox] = useState({ w: 660, h: 660 });
  // En el panel ancho el lienzo no es cuadrado: la esfera se mide por el alto (o por media anchura, si es menos).
  const wide = box.w > box.h * 1.25;
  const size = wide ? Math.round(Math.min(box.h - 30, box.w * 0.5)) : box.w;
  const [shown, setShown] = useState<View>({ lon: DEFAULT_VIEW[0], lat: DEFAULT_VIEW[1], k: 1, f: 0 });
  const lit = useRef<{ key: string; ring: Vecs; dots: Lit["dots"] } | null>(null);
  const glow = useRef(0);
  const [hover, setHover] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  // Entrada (solo la primera vez que el globo entra en pantalla, nunca al filtrar): llega girando hacia América mientras
  // unas partículas forman los contornos; después aparecen los puntos de venta. En pantallas pequeñas o táctiles, solo
  // el giro. Con «menos movimiento» no hay entrada. Si la persona toca el globo o ya hay un país elegido, se salta.
  const intro = useRef<{ state: "wait" | "run" | "done"; t0: number; seen: boolean; parts: Part[] | null }>({ state: "wait", t0: 0, seen: false, parts: null });
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof IntersectionObserver === "undefined") { intro.current.seen = true; return; }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { intro.current.seen = true; io.disconnect(); }
    }, { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  // Lo que cambia sin volver a montar el ciclo de animación.
  const inHome = Boolean(home?.active);
  const scene = `${selected ?? ""}/${inHome ? 1 : 0}`;
  const zoomedByHand = handZoom === scene;
  const live = useRef({ points, total, selected, size, inHome, scene, box, focus });
  useEffect(() => { live.current = { points, total, selected, size, inHome, scene, box, focus }; });
  const zoomTo = (k: number) => {
    const next = Math.max(1, Math.min(8, k));
    view.current.k = next;
    const on = next > 1.04 ? live.current.scene : null;
    if (on !== manual.current) { manual.current = on; setHandZoom(on); }
    lastTouch.current = performance.now();
  };
  const resetZoom = () => { manual.current = null; setHandZoom(null); lastTouch.current = -1e9; };
  const [seenRestart, setSeenRestart] = useState(restart);
  if (seenRestart !== restart) { setSeenRestart(restart); setHandZoom(null); }
  useEffect(() => { manual.current = null; lastTouch.current = -1e9; }, [restart]);
  // La rueda acerca y aleja. Si la persona venía bajando por la página y el cursor pasa por el globo, la página sigue
  // su camino: solo acerca cuando el gesto empieza sobre el globo (o es un pellizco del trackpad, que llega con Ctrl).
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    let outside = -1e9;
    const anywhere = (e: WheelEvent) => { if (!el.contains(e.target as Node)) outside = performance.now(); };
    const onWheel = (e: WheelEvent) => {
      const now = performance.now();
      if (!e.ctrlKey && now - outside < 500) { outside = now; return; }
      // Al tope, de lejos, la rueda vuelve a ser de la página.
      if (!e.ctrlKey && e.deltaY > 0 && view.current.k <= 1.001) return;
      e.preventDefault();
      zoomTo(view.current.k * Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0018)));
    };
    window.addEventListener("wheel", anywhere, { passive: true, capture: true });
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => { window.removeEventListener("wheel", anywhere, { capture: true }); el.removeEventListener("wheel", onWheel); };
  }, []);
  // Los departamentos se cargan la primera vez que se entra a Colombia.
  const [depts, setDepts] = useState<Dept[] | null>(null);
  const [hoverRegion, setHoverRegion] = useState<string | null>(null);
  useEffect(() => {
    if (!inHome || depts) return;
    let alive = true;
    import("./globe-colombia").then((d) => {
      if (alive) setDepts(d.DEPARTMENTS.map((x) => ({ key: placeKey(x.n), center: unit(x.c[0], x.c[1]), rings: x.r.map((r) => toVecs(r, 20)) })));
    });
    return () => { alive = false; };
  }, [inHome, depts]);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.max(240, Math.round(entry.contentRect.width)), h = Math.max(240, Math.round(entry.contentRect.height));
      setBox((old) => (old.w === w && old.h === h ? old : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Los contornos pesan: se cargan aparte, cuando el globo ya está en pantalla.
  useEffect(() => {
    let alive = true;
    import("./globe-data").then((d) => {
      if (!alive) return;
      geo.current = { // Ojo: `map(toVecs)` le pasaría el índice como escala y deformaría cada contorno.
      coasts: d.COASTS.map((c) => toVecs(c)), home: d.HOME_COASTS.map((c) => toVecs(c)), raw: d.COASTS, dots: toVecs(d.LAND_DOTS), dotsLL: d.LAND_DOTS };
      lastTouch.current = -1e9;
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0, drawn = "";
    const tick = (now: number) => {
      const { points: pts, selected: sel, size: px, inHome: atColombia, scene: now_scene, box: bx, focus: centred } = live.current;
      const v = view.current;
      const isWide = bx.w > bx.h * 1.25;
      const target = sel ? pts.find((p) => p.key === sel) : null;
      const it = intro.current;
      let fx: Intro | undefined;
      if (it.state !== "done") {
        const busy = reduce || Boolean(drag.current) || Boolean(sel) || atColombia || manual.current !== null;
        if (it.state === "wait" && !busy && it.seen && geo.current) {
          const lite = px < 480 || window.matchMedia("(pointer: coarse)").matches;
          it.parts = lite ? null : [...sampleParts(geo.current.coasts, 4300, false), ...sampleParts(geo.current.home, 160, true)];
          it.state = "run"; it.t0 = now;
        }
        const at = it.state === "run" ? (now - it.t0) / (px < 480 ? 650 : 1000) : 0;
        if (busy || at >= INTRO_SECONDS) {
          it.state = "done"; it.parts = null;
          setEntered(true);
        } else {
          // Llega girando: empieza 46° al occidente y un poco más lejos, y termina con América al frente.
          const e = easeOut(at / 0.95);
          v.lon = DEFAULT_VIEW[0] - 46 * (1 - e); v.lat = DEFAULT_VIEW[1]; v.k = 0.95 + 0.05 * e;
          fx = { t: at, parts: it.parts, coast: it.parts ? clamp01((at - 0.62) / 0.22) : clamp01(at / 0.6), marks: clamp01((at - 0.7) / 0.25) };
          if (at >= 0.72) setEntered(true);
        }
      }
      if (!drag.current && it.state === "done") {
        let goal: View | null = null;
        if (manual.current === now_scene) goal = null;
        else if (atColombia) goal = HOME_VIEW;
        // En el panel ancho el país elegido es el protagonista: se acerca bastante más.
        else if (target && target.lon !== null && target.lat !== null) goal = { lon: target.lon, lat: target.lat, k: isWide ? Math.max(1.9, Math.min(6.5, 104 / target.span)) : Math.max(1.3, Math.min(3.6, 56 / target.span)) };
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
      // El corrimiento al centro y el encendido del país siguen a la selección, aunque la persona haya acercado a mano.
      {
        const ease = reduce ? 1 : 0.075;
        const f = v.f ?? 0, toF = isWide && centred ? 1 : 0;
        v.f = Math.abs(toF - f) < 0.002 ? toF : f + (toF - f) * ease;
        const want = isWide && !atColombia && target && target.lon !== null && target.lat !== null ? target : null;
        if (want && geo.current && lit.current?.key !== want.key) {
          const ring = ringAt(geo.current.raw, want.lon!, want.lat!);
          const dots: Lit["dots"] = [];
          if (ring) for (let i = 0; i < geo.current.dotsLL.length; i += 2) {
            const lo = geo.current.dotsLL[i] / 10, la = geo.current.dotsLL[i + 1] / 10;
            if (inRing(ring, lo, la)) { const u = unit(lo, la); dots.push({ x: u[0], y: u[1], z: u[2], w: noise(i) }); }
          }
          lit.current = ring ? { key: want.key, ring: toVecs(ring), dots } : null;
          glow.current = 0;
        }
        const toG = want && lit.current?.key === want.key ? 1 : 0;
        glow.current = Math.abs(toG - glow.current) < 0.004 ? toG : glow.current + (toG - glow.current) * (reduce ? 1 : 0.06);
        if (!want && glow.current === 0) lit.current = null;
      }
      const key = `${v.lon.toFixed(2)}/${v.lat.toFixed(2)}/${v.k.toFixed(3)}/${(v.f ?? 0).toFixed(3)}/${glow.current.toFixed(2)}/${bx.w}x${bx.h}/${geo.current ? 1 : 0}/${pts.length}/${atColombia ? 1 : 0}/${fx ? fx.t.toFixed(3) : ""}`;
      if (key !== drawn) {
        drawn = key;
        const el = canvas.current;
        const ctx = el?.getContext("2d");
        if (el && ctx) {
          const dpr = Math.min(2, window.devicePixelRatio || 1);
          if (el.width !== Math.round(bx.w * dpr) || el.height !== Math.round(bx.h * dpr)) { el.width = Math.round(bx.w * dpr); el.height = Math.round(bx.h * dpr); }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          const arcs = atColombia ? [] : pts.filter((p) => p.lon !== null).slice(0, 7).map((p) => unit(p.lon!, p.lat!));
          drawGlobe(ctx, px, v, geo.current, arcs, !atColombia, fx, frameOf(bx.w, bx.h, v.f ?? 0), lit.current ? { ...lit.current, mix: glow.current } : null);
        }
        setShown({ ...v });
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  const s = size / 660;
  const frame = frameOf(box.w, box.h, shown.f ?? 0);
  const P = projector(shown, size, frame.cx, frame.cy);
  const zoomed = shown.k > 1.25;
  const atHome = Math.abs(shortest(DEFAULT_VIEW[0], shown.lon) - DEFAULT_VIEW[0]) < 9 && Math.abs(shown.lat - DEFAULT_VIEW[1]) < 8;
  const located = inHome ? [] : points.filter((p) => p.lon !== null);
  // Colombia por zonas: cada zona, con sus departamentos proyectados y el punto donde va su etiqueta.
  const regionMax = Math.max(1, ...(home?.regions ?? []).map((r) => r.value));
  const zones = inHome && depts && shown.k > 2.4 ? (home?.regions ?? []).map((region) => {
    const own = region.departments.map(placeKey);
    const parts = depts.filter((d) => own.includes(d.key));
    let d = "";
    for (const part of parts) for (const ring of part.rings) {
      for (let i = 0; i < ring.length; i += 3) {
        const [x, y] = P(ring[i], ring[i + 1], ring[i + 2]);
        d += `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
      }
      d += "Z";
    }
    const anchor = REGION_ANCHORS.find(([k]) => own.includes(k));
    const at = (anchor ? parts.find((p) => p.key === anchor[0]) : null) ?? parts[0];
    const [ax, ay] = at ? P(at.center[0], at.center[1], at.center[2]) : [0, 0];
    return { region, d, ax, ay, offset: anchor?.[1] ?? ([60, 40] as [number, number]), drawn: parts.length > 0 };
  }).filter((z) => z.drawn) : [];
  const [hx, hy, hz] = P(...unit(HOME_LL[0], HOME_LL[1]));
  const labelled = new Set(located.slice(0, size < 480 ? 3 : 7).map((p) => p.key));
  const degPerPx = 1 / (size * 0.44 * shown.k * RAD);
  // Dónde va la etiqueta de cada país en la vista general: si dos quedan una sobre otra del mismo lado, la de abajo se corre.
  const spots = new Map<string, [number, number]>();
  if (!zoomed && atHome && !dragging) {
    const sc = Math.max(0.62, s), gap = Math.max(30, 33 * s);
    const items = located.filter((c) => labelled.has(c.key)).map((c) => {
      const [x, y, z] = P(...unit(c.lon!, c.lat!));
      const [ox, oy] = (LABEL_OFFSET[c.norm] ?? [44, -26]).map((v) => v * sc);
      return { key: c.key, x: x + ox, y: y + oy, right: ox > 0, z };
    }).filter((i) => i.z > 0.04);
    for (const side of [true, false]) {
      const col = items.filter((i) => i.right === side).sort((a, b) => a.y - b.y);
      for (let i = 1; i < col.length; i++) {
        for (let j = 0; j < i; j++) if (Math.abs(col[i].y - col[j].y) < gap && Math.abs(col[i].x - col[j].x) < 150 * sc) col[i].y = col[j].y + gap;
      }
      for (const i of col) spots.set(i.key, [i.x, i.y]);
    }
  }

  return (
    <div ref={wrap} role="group" aria-label={t("Mapa de ventas por país")} tabIndex={0} data-zoom={shown.k.toFixed(2)} data-entrada={entered ? "lista" : "en-curso"}
      className={`relative aspect-square w-full max-w-[42rem] touch-none select-none justify-self-center overflow-hidden rounded-2xl outline-none focus-visible:ring-1 focus-visible:ring-[#7fd0ff] xl:absolute xl:inset-0 xl:aspect-auto xl:max-w-none ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
      title={t("Arrastra para girar el globo; usa la rueda o pellizca para acercarte")}
      onPointerEnter={() => { hovered.current = true; }} onPointerLeave={() => { hovered.current = false; }}
      onPointerDown={(e) => {
        fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (fingers.current.size === 2) {
          const [a, b] = [...fingers.current.values()];
          pinch.current = { dist: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), k: view.current.k };
          drag.current = null; setDragging(false);
          return;
        }
        if ((e.target as Element).closest("[data-punto]")) return;
        drag.current = { x: e.clientX, y: e.clientY, moved: 0 };
        setDragging(true);
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (fingers.current.has(e.pointerId)) fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinch.current && fingers.current.size === 2) {
          const [a, b] = [...fingers.current.values()];
          zoomTo(pinch.current.k * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.current.dist));
          return;
        }
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x, dy = e.clientY - d.y;
        d.x = e.clientX; d.y = e.clientY; d.moved += Math.abs(dx) + Math.abs(dy);
        view.current.lon -= dx * degPerPx;
        view.current.lat = Math.max(-70, Math.min(70, view.current.lat + dy * degPerPx));
      }}
      onPointerUp={(e) => {
        fingers.current.delete(e.pointerId); pinch.current = null;
        if (!drag.current) return;
        // Si giró el globo con un país elegido, ese país deja de estar elegido: manda la mano.
        if (drag.current.moved > 6 && selected && !inHome) onSelect(null);
        drag.current = null; setDragging(false); lastTouch.current = performance.now();
        e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onPointerCancel={(e) => { fingers.current.delete(e.pointerId); pinch.current = null; drag.current = null; setDragging(false); }}
      onKeyDown={(e) => {
        const step = e.key === "ArrowLeft" ? [-8, 0] : e.key === "ArrowRight" ? [8, 0] : e.key === "ArrowUp" ? [0, 6] : e.key === "ArrowDown" ? [0, -6] : null;
        if (step && e.target === e.currentTarget) {
          e.preventDefault();
          if (selected && !inHome) onSelect(null);
          view.current.lon += step[0]; view.current.lat = Math.max(-70, Math.min(70, view.current.lat + step[1]));
          lastTouch.current = performance.now();
        } else if ((e.key === "+" || e.key === "=" || e.key === "-") && e.target === e.currentTarget) {
          e.preventDefault(); zoomTo(view.current.k * (e.key === "-" ? 1 / 1.35 : 1.35));
        } else if (e.key === "Escape" && zoomedByHand) resetZoom();
        else if (e.key === "Escape" && inHome && home?.selected) home.onSelect(null);
        else if (e.key === "Escape" && selected) onSelect(null);
      }}>
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" style={{ width: box.w, height: box.h }} aria-hidden />
      <svg viewBox={`0 0 ${box.w} ${box.h}`} className={`pointer-events-none absolute inset-0 h-full w-full transition-opacity duration-300 ${entered ? "opacity-100" : "opacity-0"}`}>
        {/* Colombia por zonas: el relleno de cada zona es más intenso cuanto más pesa en la venta nacional. */}
        {zones.map(({ region, d }) => {
          const on = home?.selected === region.key, lit = on || hoverRegion === region.key;
          const dim = Boolean(home?.selected) && !on;
          const can = region.value > 0;
          return (
            <path key={region.key} d={d} data-punto data-zona={region.key} role={can ? "button" : undefined} tabIndex={can ? 0 : undefined}
              aria-label={can ? `${region.key}, ${region.share}` : undefined} aria-pressed={can ? on : undefined}
              className={can ? "pointer-events-auto cursor-pointer outline-none" : undefined}
              fill={`rgb(${C.home})`} fillOpacity={(0.08 + 0.5 * (region.value / regionMax)) * (dim ? 0.45 : 1) + (lit ? 0.14 : 0)}
              stroke={lit ? "#f2f9ff" : `rgb(${C.home})`} strokeOpacity={lit ? 0.95 : dim ? 0.3 : 0.6} strokeWidth={lit ? 1.1 : 0.6} strokeLinejoin="round"
              onClick={can ? () => home?.onSelect(on ? null : region.key) : undefined}
              onMouseEnter={can ? () => setHoverRegion(region.key) : undefined} onMouseLeave={can ? () => setHoverRegion(null) : undefined}
              onFocus={can ? () => setHoverRegion(region.key) : undefined} onBlur={can ? () => setHoverRegion(null) : undefined}
              onKeyDown={can ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); home?.onSelect(on ? null : region.key); } } : undefined} />
          );
        })}
        {zones.filter((z) => z.region.value > 0).map(({ region, ax, ay, offset }) => {
          const on = home?.selected === region.key;
          if (home?.selected && !on && hoverRegion !== region.key) return null;
          // En pantallas angostas la etiqueta lleva solo el porcentaje y sale más corta: el nombre está en la lista de abajo.
          const narrow = size < 480;
          const k = Math.max(0.5, s);
          const ox = offset[0] * k * (narrow ? 0.8 : 1), oy = offset[1] * k, right = ox > 0;
          return (
            <g key={region.key} aria-hidden="true">
              <circle cx={ax} cy={ay} r="2" fill="#f2f9ff" />
              <path d={`M${ax},${ay} L${ax + ox},${ay + oy} h${right ? 10 : -10}`} fill="none" stroke={`rgb(${C.home})`} strokeOpacity="0.75" strokeWidth="0.7" />
              <text x={ax + ox + (right ? 15 : -15)} y={ay + oy + (narrow ? 4 : -2)} textAnchor={right ? "start" : "end"} fill={C.text} fontSize={Math.max(12, 14 * s)} fontWeight="600"
                style={{ paintOrder: "stroke", stroke: "#06101a", strokeWidth: 3, strokeOpacity: 0.7 }}>{region.share}</text>
              {!narrow && <text x={ax + ox + (right ? 15 : -15)} y={ay + oy + 10} textAnchor={right ? "start" : "end"} fill={`rgb(${C.home})`} fontSize={Math.max(6.5, 7.5 * s)} letterSpacing="0.12em"
                style={{ paintOrder: "stroke", stroke: "#06101a", strokeWidth: 3, strokeOpacity: 0.7 }}>{region.key.toUpperCase()}</text>}
            </g>
          );
        })}
        {/* Colombia en la vista general: el origen también es un mercado, y se toca para verlo por zonas. */}
        {home && !inHome && hz > 0.04 && (() => {
          const k = Math.max(0.62, s), ox = 26 * k, oy = 86 * k;
          const overview = !zoomed && atHome && !dragging;
          return (
            <g data-punto data-colombia role="button" tabIndex={0} aria-label={`Colombia, ${home.share}. ${t("Ver por zonas")}`} className="pointer-events-auto cursor-pointer outline-none"
              onClick={home.onEnter} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); home.onEnter(); } }}>
              <circle cx={hx} cy={hy} r={9 * Math.max(0.8, s)} fill={`rgb(${C.home})`} fillOpacity="0.16" className="mapa-pulso" />
              <circle cx={hx} cy={hy} r={6.5 * Math.max(0.8, s)} fill="none" stroke={`rgb(${C.home})`} strokeWidth="0.9" />
              <circle cx={hx} cy={hy} r="2.4" fill={`rgb(${C.home})`} />
              <circle cx={hx} cy={hy} r="16" fill="transparent" />
              {overview && (
                <>
                  <path d={`M${hx},${hy} L${hx + ox},${hy + oy} h12`} fill="none" stroke={`rgb(${C.home})`} strokeOpacity="0.7" strokeWidth="0.7" />
                  <text x={hx + ox + 18} y={hy + oy - 2} fill={`rgb(${C.home})`} fontSize={Math.max(12, 14 * s)} fontWeight="600">{home.share}</text>
                  <text x={hx + ox + 18} y={hy + oy + 11} fill={`rgb(${C.home})`} fillOpacity="0.85" fontSize={Math.max(9, 10 * s)} letterSpacing="0.14em">COLOMBIA</text>
                </>
              )}
            </g>
          );
        })()}
        {located.map((c) => {
          const [ux, uy, uz] = unit(c.lon!, c.lat!);
          const [x, y, z] = P(ux, uy, uz);
          if (z <= 0.04 || x < -30 || y < -30 || x > box.w + 30 || y > box.h + 30) return null;
          const r = (2.6 + Math.sqrt(Math.max(0, c.value) / Math.max(1, total)) * 9) * Math.max(0.8, s) * Math.min(1.5, shown.k ** 0.3);
          const on = selected === c.key;
          const [ox, oy] = (LABEL_OFFSET[c.norm] ?? [44, -26]).map((v) => v * Math.max(0.62, s));
          const right = ox > 0;
          const [lx, ly] = spots.get(c.key) ?? [x + ox, y + oy];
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
                  <path d={`M${x},${y} L${lx},${ly} h${right ? 12 : -12}`} fill="none" stroke={`rgb(${C.glow})`} strokeOpacity="0.6" strokeWidth="0.7" />
                  <text x={lx + (right ? 18 : -18)} y={ly - 2} textAnchor={right ? "start" : "end"} fill={C.text} fontSize={Math.max(12, 14 * s)} fontWeight="600">{c.share}</text>
                  <text x={lx + (right ? 18 : -18)} y={ly + 11} textAnchor={right ? "start" : "end"} fill={C.soft} fontSize={Math.max(9, 10 * s)} letterSpacing="0.14em">{c.key.toUpperCase()}</text>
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
      {zoomedByHand && (
        <button type="button" data-punto data-vista-general onClick={resetZoom}
          className="absolute bottom-3 left-3 z-20 rounded-full xl:bottom-4 xl:left-1/2 xl:-translate-x-1/2 border border-[#7fd0ff]/40 bg-[#06101a]/70 px-3 py-1.5 text-[11px] tracking-[0.08em] text-[#f2f9ff] backdrop-blur-sm transition-colors hover:border-[#7fd0ff] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#7fd0ff]">
          {t("Vista general")}
        </button>
      )}
    </div>
  );
}
