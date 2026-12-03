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
type Geo = { coasts: Vecs[]; home: Vecs[]; mesh: Vecs[] };
/** Un mercado que pesa sobre la malla: dónde está y cuánto (0 a 1, la raíz de su venta frente a la del mayor). */
type Well = { c: [number, number, number]; w: number; s?: number };
type View = { lon: number; lat: number; k: number };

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
/**
 * Malla sobre toda la esfera: meridianos y paralelos cada `step` grados, muestreados cada grado. Cada mercado la
 * hunde y la cierra a su alrededor según lo que vende (ver `drawGlobe`); los pequeños casi no la mueven, para que
 * la forma de los países siga a la vista. Cuadro de 1,5° y profundidad 0,7 elegidos por Luis en la demostración.
 */
const MESH_STEP = 1.5, MESH_DEPTH = 0.7;
const buildMesh = (step: number): Vecs[] => {
  const lines: Vecs[] = [];
  for (let lon = -180; lon < 180; lon += step) {
    const flat: number[] = [];
    for (let lat = -89; lat <= 89; lat += 1) flat.push(lon * 10, lat * 10);
    lines.push(toVecs(flat));
  }
  for (let lat = -85.5; lat <= 85.5; lat += step) {
    const flat: number[] = [];
    for (let lon = -180; lon <= 180; lon += 1) flat.push(lon * 10, lat * 10);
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

function drawGlobe(ctx: CanvasRenderingContext2D, size: number, view: View, geo: Geo | null, arcs: [number, number, number][], wells: Well[] | null, homeDot = true) {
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
  // La malla: cada vértice se corre hacia los mercados cercanos y baja con ellos. Lo que queda fuera del lienzo no se calcula.
  const mesh = (list: Vecs[], wells: Well[]) => {
    const glow = new Path2D();
    ctx.beginPath();
    for (const v of list) {
      let pen = false, ax = 0, ay = 0, ag = 0;
      for (let i = 0; i < v.length; i += 3) {
        let x = v[i], y = v[i + 1], z = v[i + 2];
        const flat = P(x, y, z);
        if (flat[2] < -0.12 || flat[0] < -60 || flat[1] < -60 || flat[0] > size + 60 || flat[1] > size + 60) { pen = false; continue; }
        let dx = 0, dy = 0, dz = 0, sink = 0, g = 0;
        for (const p of wells) {
          const cs = x * p.c[0] + y * p.c[1] + z * p.c[2];
          if (cs < 0.9) continue;
          const u = Math.acos(Math.min(1, cs)) / (p.s ?? 0.035 + 0.115 * p.w * p.w);
          if (u > 3) continue;
          const e = Math.exp(-u * u), pull = p.w * p.w * MESH_DEPTH * 0.6 * e;
          dx += (p.c[0] - x) * pull; dy += (p.c[1] - y) * pull; dz += (p.c[2] - z) * pull;
          sink += p.w * MESH_DEPTH * 0.12 * e; g = Math.max(g, p.w * e);
        }
        let q = flat;
        if (g > 0) { x += dx; y += dy; z += dz; const n = Math.hypot(x, y, z); q = P(x / n, y / n, z / n, 1 - sink); }
        if (q[2] <= 0.02) { pen = false; continue; }
        if (pen) {
          ctx.lineTo(q[0], q[1]);
          if (Math.max(g, ag) > 0.3) { glow.moveTo(ax, ay); glow.lineTo(q[0], q[1]); }
        } else { ctx.moveTo(q[0], q[1]); pen = true; }
        ax = q[0]; ay = q[1]; ag = g;
      }
    }
    // Más cerca las líneas se separan y pueden verse un poco más; de lejos van tenues para no tapar los países.
    ctx.lineWidth = 0.5; ctx.strokeStyle = `rgba(${C.line},${Math.min(0.2, 0.097 * view.k ** 0.5).toFixed(3)})`; ctx.stroke();
    ctx.lineWidth = 0.6; ctx.strokeStyle = `rgba(${C.glow},0.16)`; ctx.stroke(glow);
  };
  if (geo) {
    // Sin `wells` no hay malla: en celular y tableta el globo va limpio, solo con los contornos.
    if (wells) mesh(geo.mesh, wells);
    lines(geo.coasts, "rgba(150,205,240,0.8)", 0.85);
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
  if (hz > 0 && homeDot) {
    ctx.shadowColor = "#a7b77a"; ctx.shadowBlur = 8; ctx.fillStyle = `rgb(${C.home})`;
    ctx.beginPath(); ctx.arc(hx, hy, 3, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
  }
}

const shortest = (from: number, to: number) => from + ((((to - from) % 360) + 540) % 360) - 180;

/**
 * La Tierra como esfera, con América al frente: un punto por país donde se vende. Se arrastra para girarla (al
 * soltarla vuelve despacio a América) y, al elegir un país, gira y se acerca hasta dejarlo al centro. En reposo se
 * mece apenas; se detiene al acercar el cursor, y no se mueve si la persona pidió menos movimiento.
 * Con `home`, Colombia también se puede tocar: el globo se acerca y la muestra por zonas comerciales.
 */
export function SalesGlobe({ points, total, selected, onSelect, home }: {
  points: GlobePoint[]; total: number; selected: string | null; onSelect: (key: string | null) => void; home?: GlobeHome;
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
  // La malla y su juego con el cursor son detalles de escritorio (mouse o trackpad): en pantallas táctiles no van.
  const desktop = useRef(false);
  const cursor = useRef<{ c: [number, number, number]; w: number; goal: number }>({ c: [0, 0, 1], w: 0, goal: 0 });
  useEffect(() => {
    const mq = window.matchMedia("(hover: hover) and (pointer: fine)");
    const sync = () => { desktop.current = mq.matches; };
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; k: number } | null>(null);
  const [size, setSize] = useState(660);
  const [shown, setShown] = useState<View>({ lon: DEFAULT_VIEW[0], lat: DEFAULT_VIEW[1], k: 1 });
  const [hover, setHover] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  // Lo que cambia sin volver a montar el ciclo de animación.
  const inHome = Boolean(home?.active);
  const scene = `${selected ?? ""}/${inHome ? 1 : 0}`;
  const zoomedByHand = handZoom === scene;
  const live = useRef({ points, total, selected, size, inHome, scene });
  useEffect(() => { live.current = { points, total, selected, size, inHome, scene }; });
  const zoomTo = (k: number) => {
    const next = Math.max(1, Math.min(8, k));
    view.current.k = next;
    const on = next > 1.04 ? live.current.scene : null;
    if (on !== manual.current) { manual.current = on; setHandZoom(on); }
    lastTouch.current = performance.now();
  };
  const resetZoom = () => { manual.current = null; setHandZoom(null); lastTouch.current = -1e9; };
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
    const ro = new ResizeObserver(([entry]) => setSize(Math.max(240, Math.round(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Los contornos pesan: se cargan aparte, cuando el globo ya está en pantalla.
  useEffect(() => {
    let alive = true;
    import("./globe-data").then((d) => {
      if (!alive) return;
      geo.current = { // Ojo: `map(toVecs)` le pasaría el índice como escala y deformaría cada contorno.
      coasts: d.COASTS.map((c) => toVecs(c)), home: d.HOME_COASTS.map((c) => toVecs(c)), mesh: buildMesh(MESH_STEP) };
      lastTouch.current = -1e9;
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0, drawn = "";
    const tick = (now: number) => {
      const { points: pts, selected: sel, size: px, inHome: atColombia, scene: now_scene } = live.current;
      const v = view.current;
      const target = sel ? pts.find((p) => p.key === sel) : null;
      if (!drag.current) {
        let goal: View | null = null;
        if (manual.current === now_scene) goal = null;
        else if (atColombia) goal = HOME_VIEW;
        else if (target && target.lon !== null && target.lat !== null) goal = { lon: target.lon, lat: target.lat, k: Math.max(1.3, Math.min(3.6, 56 / target.span)) };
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
      // La malla cede bajo el cursor y se recupera al salir (no si la persona pidió menos movimiento).
      const cur = cursor.current;
      cur.w += ((desktop.current && !reduce ? cur.goal : 0) - cur.w) * 0.14;
      if (cur.w < 0.004) cur.w = 0;
      const key = `${v.lon.toFixed(2)}/${v.lat.toFixed(2)}/${v.k.toFixed(3)}/${px}/${geo.current ? 1 : 0}/${pts.length}/${atColombia ? 1 : 0}/${desktop.current ? 1 : 0}/${cur.w ? `${cur.w.toFixed(3)}:${cur.c.map((n) => n.toFixed(3)).join(",")}` : 0}`;
      if (key !== drawn) {
        drawn = key;
        const el = canvas.current;
        const ctx = el?.getContext("2d");
        if (el && ctx) {
          const dpr = Math.min(2, window.devicePixelRatio || 1);
          if (el.width !== Math.round(px * dpr)) { el.width = Math.round(px * dpr); el.height = Math.round(px * dpr); }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          const arcs = atColombia ? [] : pts.filter((p) => p.lon !== null).slice(0, 7).map((p) => unit(p.lon!, p.lat!));
          // Los mercados que hunden la malla: cada país con venta, según la raíz de su venta frente a la del mayor.
          const top = Math.max(1, ...pts.map((p) => p.value));
          const wells: Well[] = atColombia ? [] : pts.filter((p) => p.lon !== null && p.value > 0).slice(0, 40).map((p) => ({ c: unit(p.lon!, p.lat!), w: Math.sqrt(p.value / top) }));
          if (cur.w) wells.push({ c: cur.c, w: cur.w, s: 0.11 / Math.max(1, v.k) ** 0.6 });
          drawGlobe(ctx, px, v, geo.current, arcs, desktop.current ? wells : null, !atColombia);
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
    <div ref={wrap} role="group" aria-label={t("Mapa de ventas por país")} tabIndex={0} data-zoom={shown.k.toFixed(2)}
      className={`relative aspect-square w-full max-w-[42rem] touch-none select-none justify-self-center overflow-hidden rounded-2xl outline-none focus-visible:ring-1 focus-visible:ring-[#7fd0ff] ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
      title={t("Arrastra para girar el globo; usa la rueda o pellizca para acercarte")}
      onPointerEnter={() => { hovered.current = true; }} onPointerLeave={() => { hovered.current = false; cursor.current.goal = 0; }}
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
        // Con el mouse, el punto del globo bajo el cursor (la proyección al revés) es donde cede la malla.
        if (e.pointerType === "mouse") {
          const box = e.currentTarget.getBoundingClientRect(), v = view.current, r = size * 0.44 * v.k;
          const x1 = (e.clientX - box.left - size / 2) / r, y2 = (size / 2 - (e.clientY - box.top)) / r, d2 = x1 * x1 + y2 * y2;
          if (d2 < 0.98) {
            const z2 = Math.sqrt(1 - d2), sl = Math.sin(v.lon * RAD), cl = Math.cos(v.lon * RAD), sp = Math.sin(v.lat * RAD), cp = Math.cos(v.lat * RAD);
            const z1 = -y2 * sp + z2 * cp;
            cursor.current.c = [x1 * cl + z1 * sl, y2 * cp + z2 * sp, -x1 * sl + z1 * cl];
            cursor.current.goal = 0.55;
          } else cursor.current.goal = 0;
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
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" style={{ width: size, height: size }} aria-hidden />
      <svg viewBox={`0 0 ${size} ${size}`} className="pointer-events-none absolute inset-0 h-full w-full">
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
              <text x={ax + ox + (right ? 15 : -15)} y={ay + oy + (narrow ? 4 : -2)} textAnchor={right ? "start" : "end"} fill={C.text} fontSize={Math.max(11, 13 * s)} fontWeight="600"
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
                  <text x={hx + ox + 18} y={hy + oy - 2} fill={`rgb(${C.home})`} fontSize={Math.max(11, 13 * s)} fontWeight="600">{home.share}</text>
                  <text x={hx + ox + 18} y={hy + oy + 11} fill={`rgb(${C.home})`} fillOpacity="0.85" fontSize={Math.max(7, 7.5 * s)} letterSpacing="0.14em">COLOMBIA</text>
                </>
              )}
            </g>
          );
        })()}
        {located.map((c) => {
          const [ux, uy, uz] = unit(c.lon!, c.lat!);
          const [x, y, z] = P(ux, uy, uz);
          if (z <= 0.04 || x < -30 || y < -30 || x > size + 30 || y > size + 30) return null;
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
                  <text x={lx + (right ? 18 : -18)} y={ly - 2} textAnchor={right ? "start" : "end"} fill={C.text} fontSize={Math.max(11, 13 * s)} fontWeight="600">{c.share}</text>
                  <text x={lx + (right ? 18 : -18)} y={ly + 11} textAnchor={right ? "start" : "end"} fill={C.soft} fontSize={Math.max(7, 7.5 * s)} letterSpacing="0.14em">{c.key.toUpperCase()}</text>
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
          className="absolute bottom-3 left-3 rounded-full border border-[#7fd0ff]/40 bg-[#06101a]/70 px-3 py-1.5 text-[11px] tracking-[0.08em] text-[#f2f9ff] backdrop-blur-sm transition-colors hover:border-[#7fd0ff] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#7fd0ff]">
          {t("Vista general")}
        </button>
      )}
    </div>
  );
}
