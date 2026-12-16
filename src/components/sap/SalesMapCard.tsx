"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Maximize2, X } from "lucide-react";
import { Tr } from "@/components/ui/Tr";
import { useT } from "@/lib/i18n/client";
import { formatCompactCurrency, formatCompactUsd, formatCurrency } from "@/lib/format";
import { properName } from "@/lib/sap/proper-name";
import type { SalesSlice, SalesSummary } from "@/lib/sap/sales";
import { COUNTRY_LL } from "./globe-countries";
import { placeKey } from "./SalesGlobe";
import { C, formatFullUsd, growth, norm, pct, RowGrowth } from "./SalesMap";

const RAD = Math.PI / 180;
const HOME: [number, number] = [-73.5, 4];
const unit = (lon: number, lat: number): [number, number, number] => {
  const l = lon * RAD, p = lat * RAD;
  return [Math.cos(p) * Math.sin(l), Math.sin(p), Math.cos(p) * Math.cos(l)];
};
const toVecs = (flat: number[]) => {
  const out = new Float32Array((flat.length / 2) * 3);
  for (let i = 0, j = 0; i < flat.length; i += 2, j += 3) { const [x, y, z] = unit(flat[i] / 10, flat[i + 1] / 10); out[j] = x; out[j + 1] = y; out[j + 2] = z; }
  return out;
};

const WIDE = "(min-width: 1280px)";
const subscribeWide = (cb: () => void) => { const m = window.matchMedia(WIDE); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); };
const still = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * El mapa de ventas en pantallas anchas (aprobado por Luis sobre la maqueta `globo-tarjeta.html`, 15 dic 2026): en la
 * página queda una franja baja con una tierra pequeña y las cifras clave; al tocarla, el mapa crece hasta el centro de
 * la pantalla y ahí hace su entrada. El mapa grande no se monta mientras esté cerrado. Se cierra con la X, con Esc o
 * tocando afuera. En pantallas angostas no cambia nada: el mapa sigue en la página.
 */
export function SalesMapCard({ items, zones, intl, grandTotal, basis, home, selected, loading = false, children }: {
  items: SalesSlice[]; zones: SalesSlice[]; intl: SalesSummary["intl"]; grandTotal: number; basis: string;
  /** Mercado nacional abierto en el mapa: la franja resume las zonas en vez de los países. */
  home: boolean;
  /** País o zona elegidos en el mapa, para decirlo en la franja. */
  selected: string | null; loading?: boolean;
  /** El mapa completo (`SalesMap`). */
  children: React.ReactNode;
}) {
  const t = useT();
  const wide = useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches, () => false);
  const [wantOpen, setOpen] = useState(false);
  const open = wantOpen && wide;
  const strip = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null), closeBtn = useRef<HTMLButtonElement>(null);

  // Resumen de la franja: países del mercado internacional o, con Colombia abierta (o sin exterior), zonas.
  const national = useMemo(() => zones.filter((z) => placeKey(z.key) !== "exterior"), [zones]);
  const byZone = home || items.length === 0;
  const inUsd = !byZone && items.every((i) => i.usd !== null && i.usd !== undefined);
  const rows = useMemo(() => (byZone ? national : items).map((i) => {
    const amount = Number(i.amount), prevCop = i.prev === null || i.prev === undefined ? null : Number(i.prev);
    const prevUsd = i.prev_usd === null || i.prev_usd === undefined ? null : Number(i.prev_usd);
    const usdCompare = inUsd && prevUsd !== null && (prevUsd > 0 || !(prevCop && prevCop > 0));
    return { key: i.key, value: inUsd ? Number(i.usd) : amount, now: usdCompare ? Number(i.usd) : amount, prev: usdCompare ? prevUsd : prevCop };
  }), [byZone, national, items, inUsd]);
  const sum = rows.reduce((n, r) => n + Math.max(0, r.value), 0), max = Math.max(1, ...rows.map((r) => r.value));
  const allZones = zones.reduce((n, z) => n + Math.max(0, Number(z.amount)), 0);
  const marketValue = byZone ? sum : inUsd && intl?.usd !== null && intl?.usd !== undefined ? Number(intl.usd) : Number(intl?.amount ?? sum);
  const marketUsd = !byZone && inUsd && intl?.prev_usd !== null && intl?.prev_usd !== undefined && Number(intl.prev_usd) > 0;
  const nationalPrev = national.every((z) => z.prev !== null) ? national.reduce((n, z) => n + Number(z.prev), 0) : null;
  const marketGrowth = byZone ? growth(sum, nationalPrev)
    : intl ? growth(marketUsd ? Number(intl.usd) : Number(intl.amount), marketUsd ? Number(intl.prev_usd) : intl.prev === null ? null : Number(intl.prev)) : null;
  const money = inUsd ? formatCompactUsd : formatCompactCurrency;
  const tone = byZone ? C.home : C.line;
  const facts: [string, string][] = byZone
    ? [[String(national.length), t(national.length === 1 ? "Zona" : "Zonas")], [pct(sum, allZones) || "—", t("De la venta")]]
    : [[String(items.length), t(items.length === 1 ? "País" : "Países")], [String(Number(intl?.customers ?? 0)), t(Number(intl?.customers ?? 0) === 1 ? "Cliente" : "Clientes")],
      // Con un país elegido el total de la pantalla ya es solo el de ese país: la participación del mercado no aplica.
      ...(selected ? [] : [[pct(Number(intl?.amount ?? 0), grandTotal) || "—", t("De la venta")] as [string, string]])];
  const targets = useMemo(() => (byZone ? [] : items.map((i) => COUNTRY_LL[norm(i.key)]).filter(Boolean).slice(0, 14).map((l) => unit(l[0], l[1]))), [byZone, items]);

  // Abierto: la caja crece desde la franja hasta su sitio en el centro; el fondo no se desplaza; Esc cierra.
  useLayoutEffect(() => {
    if (!open) return;
    const from = strip.current?.getBoundingClientRect(), el = panel.current;
    if (from && el && !still()) {
      const to = el.getBoundingClientRect();
      el.animate([
        { transformOrigin: "top left", transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`, opacity: 0.35 },
        { transformOrigin: "top left", transform: "none", opacity: 1 },
      ], { duration: 520, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
    }
    closeBtn.current?.focus({ preventScroll: true });
    const root = document.documentElement, before = root.style.overflow;
    root.style.overflow = "hidden";
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", key);
    const back = strip.current;
    return () => { root.style.overflow = before; window.removeEventListener("keydown", key); back?.focus({ preventScroll: true }); };
  }, [open]);

  return (
    <>
      <button type="button" ref={strip} onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open} data-testid="mapa-franja"
        aria-label={`${t(byZone ? "Ventas facturadas por zona" : "Ventas facturadas por país")}: ${t("Explorar el mapa")}`}
        className="mapa-franja relative hidden w-full items-center gap-7 overflow-hidden rounded-2xl pr-7 text-left xl:grid" style={{ color: "#d5e3ed" }}>
        {loading && <span className="mapa-cargando absolute inset-x-0 top-0 h-[2px]" aria-hidden />}
        <MiniGlobe targets={targets} paused={open} />
        <span className="block min-w-0">
          <span className="block truncate text-[10px] uppercase tracking-[0.18em]" style={{ color: tone }}>
            {byZone ? <Tr>Ventas facturadas por zona</Tr> : <Tr>Ventas facturadas por país</Tr>} · {byZone ? <Tr>Mercado nacional</Tr> : <Tr>Mercado internacional</Tr>}
            {selected && <span style={{ color: C.text }}> · {properName(selected)}</span>}
          </span>
          <span className="num mt-1 block whitespace-nowrap text-[2.1rem] font-light leading-tight" style={{ color: C.text }} data-testid="mapa-franja-total">
            {byZone ? formatCurrency(Math.round(marketValue)) : inUsd ? formatFullUsd(marketValue) : formatCurrency(Math.round(marketValue))}
          </span>
          <span className="mt-2 flex gap-6">
            {facts.map(([v, l]) => (
              <span key={l}><span className="num block text-lg" style={{ color: C.text }}>{v}</span><span className="block text-[10px] uppercase tracking-[0.14em]" style={{ color: C.soft }}>{l}</span></span>
            ))}
            {marketGrowth && (
              <span title={basis}><span className="num block text-lg" style={{ color: marketGrowth.up ? C.up : C.down }}>{marketGrowth.text}</span>
                <span className="block text-[10px] uppercase tracking-[0.14em]" style={{ color: C.soft }}><Tr>Crecimiento</Tr></span></span>
            )}
          </span>
        </span>
        <span className="block min-w-0" data-testid="mapa-franja-top">
          {rows.slice(0, 3).map((r, i) => (
            <span key={r.key} className="grid grid-cols-[1.3rem_minmax(0,8.5rem)_minmax(1rem,1fr)_auto_2.6rem_3.1rem] items-center gap-2.5 border-b py-[0.45rem] text-[13px] last:border-b-0" style={{ borderColor: "rgba(111,180,224,.08)" }}>
              <span className="num text-[10px] opacity-70" style={{ color: tone }}>{String(i + 1).padStart(2, "0")}</span>
              <span className="truncate">{properName(r.key)}</span>
              <span className="h-[3px] rounded-full" style={{ background: "rgba(111,180,224,.12)" }} aria-hidden>
                <span className="block h-full rounded-full" style={{ width: `${Math.max(2, (Math.max(0, r.value) / max) * 100)}%`, background: byZone ? "linear-gradient(90deg,#7d8c4a,#c5d59a)" : "linear-gradient(90deg,#3f86b4,#7fd0ff)" }} />
              </span>
              <span className="num whitespace-nowrap text-right">{money(r.value)}</span>
              <span className="num whitespace-nowrap text-right font-semibold" style={{ color: C.text }}>{pct(r.value, sum)}</span>
              <RowGrowth now={r.now} prev={r.prev} basis={basis} />
            </span>
          ))}
        </span>
        <span className="mapa-franja-abrir inline-flex items-center gap-2.5 whitespace-nowrap rounded-full px-4 py-2.5 text-[13px]" style={{ color: C.text }}>
          <Tr>Explorar el mapa</Tr> <Maximize2 size={14} aria-hidden />
        </span>
      </button>
      {open ? (
        <div className="mapa-velo" onClick={() => setOpen(false)} data-testid="mapa-velo">
          <div ref={panel} className="mapa-abierto" role="dialog" aria-modal="true" aria-label={t(byZone ? "Ventas facturadas por zona" : "Ventas facturadas por país")} onClick={(e) => e.stopPropagation()}>
            <button type="button" ref={closeBtn} onClick={() => setOpen(false)} aria-label={t("Cerrar el mapa")} title={`${t("Cerrar el mapa")} (Esc)`} className="mapa-cerrar" data-testid="mapa-cerrar"><X size={17} aria-hidden /></button>
            {children}
          </div>
        </div>
      ) : !wide ? <div className="xl:hidden">{children}</div> : null}
    </>
  );
}

/** Tierra pequeña de la franja: solo contornos, Colombia en verde y una línea fina hacia cada país donde se vende. */
function MiniGlobe({ targets, paused }: { targets: [number, number, number][]; paused: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const geo = useRef<{ coasts: Float32Array[]; home: Float32Array[] } | null>(null);
  const live = useRef({ targets, paused });
  useEffect(() => { live.current = { targets, paused }; }, [targets, paused]);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    let alive = true, raf = 0, seen = false;
    const S = 336, r = 136, c = S / 2, o = unit(HOME[0], HOME[1]), quiet = still();
    const draw = (now: number) => {
      raf = 0;
      const ctx = el.getContext("2d"), g = geo.current;
      if (!ctx || !g) return;
      // No da la vuelta completa: se mece alrededor de América, así Colombia y las líneas siempre están a la vista.
      const lon = (-80 + (quiet ? 0 : Math.sin(now / 5200) * 16)) * RAD, lat = 14 * RAD;
      const sl = Math.sin(lon), cl = Math.cos(lon), sp = Math.sin(lat), cp = Math.cos(lat);
      const P = (x: number, y: number, z: number, lift = 1): [number, number, number] => { const x1 = x * cl - z * sl, z1 = x * sl + z * cl; return [c + r * lift * x1, c - r * lift * (y * cp - z1 * sp), y * sp + z1 * cp]; };
      ctx.clearRect(0, 0, S, S);
      const atm = ctx.createRadialGradient(c, c, r * 0.92, c, c, r * 1.2);
      atm.addColorStop(0, "rgba(127,208,255,0)"); atm.addColorStop(0.4, "rgba(127,208,255,.28)"); atm.addColorStop(1, "rgba(127,208,255,0)");
      ctx.fillStyle = atm; ctx.beginPath(); ctx.arc(c, c, r * 1.2, 0, 7); ctx.fill();
      const body = ctx.createRadialGradient(c - r * 0.3, c - r * 0.4, r * 0.05, c, c, r);
      body.addColorStop(0, "#1b4466"); body.addColorStop(0.55, "#0c2238"); body.addColorStop(1, "#050d16");
      ctx.fillStyle = body; ctx.beginPath(); ctx.arc(c, c, r, 0, 7); ctx.fill();
      const trace = (list: Float32Array[]) => {
        ctx.beginPath();
        for (const v of list) { let pen = false; for (let i = 0; i < v.length; i += 3) { const [x, y, z] = P(v[i], v[i + 1], v[i + 2]); if (z <= 0.01) { pen = false; continue; } if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; } } }
      };
      ctx.lineJoin = "round"; ctx.strokeStyle = "rgba(150,205,240,.42)"; ctx.lineWidth = 1; trace(g.coasts); ctx.stroke();
      trace(g.home); ctx.fillStyle = "rgba(197,213,154,.5)"; ctx.fill(); ctx.strokeStyle = "rgba(197,213,154,.95)"; ctx.lineWidth = 1.4; ctx.stroke();
      const pulse = quiet ? 0 : (now / 2600) % 1;
      live.current.targets.forEach((d, n) => {
        const ang = Math.acos(Math.min(1, o[0] * d[0] + o[1] * d[1] + o[2] * d[2])), sin = Math.sin(ang) || 1;
        const at = (k: number) => { const a = Math.sin((1 - k) * ang) / sin, b = Math.sin(k * ang) / sin; return P(o[0] * a + d[0] * b, o[1] * a + d[1] * b, o[2] * a + d[2] * b, 1 + 0.16 * Math.sin(Math.PI * k) * Math.min(1, ang * 1.6)); };
        ctx.beginPath(); for (let k = 0; k <= 18; k++) { const [x, y] = at(k / 18); if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
        ctx.strokeStyle = "rgba(127,208,255,.5)"; ctx.lineWidth = 1; ctx.stroke();
        // Un destello viaja de Colombia al país.
        if (!quiet) { const k = (pulse + n * 0.09) % 1, [x, y] = at(k); ctx.fillStyle = `rgba(230,246,255,${0.9 * Math.sin(Math.PI * k)})`; ctx.beginPath(); ctx.arc(x, y, 1.6, 0, 7); ctx.fill(); }
      });
      // Solo se mueve mientras está a la vista y el mapa grande está cerrado.
      if (!quiet && seen && !live.current.paused && alive) raf = requestAnimationFrame(draw);
    };
    const kick = () => { if (!raf && alive) raf = requestAnimationFrame(draw); };
    import("./globe-data").then((d) => { if (!alive) return; geo.current = { coasts: d.COASTS.map((x) => toVecs(x)), home: d.HOME_COASTS.map((x) => toVecs(x)) }; kick(); });
    const io = new IntersectionObserver((entries) => { seen = entries.some((e) => e.isIntersecting); if (seen) kick(); });
    io.observe(el);
    const again = window.setInterval(() => { if (seen && !live.current.paused && !quiet) kick(); }, 600);
    return () => { alive = false; io.disconnect(); window.clearInterval(again); if (raf) cancelAnimationFrame(raf); };
  }, []);
  // Al cambiar los países (otro filtro) se redibuja aunque esté quieto.
  return <canvas ref={canvas} width={336} height={336} className="block h-[168px] w-[168px]" aria-hidden data-testid="mapa-mini" data-destinos={targets.length} />;
}
