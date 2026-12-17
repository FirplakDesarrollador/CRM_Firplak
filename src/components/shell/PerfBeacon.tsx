"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

type Sample = {
  kind: "load" | "nav" | "cache";
  route: string;
  total_ms: number;
  ttfb_ms?: number | null;
  fetch_ms?: number | null;
  proxy_ms?: number | null;
  warm_s?: number | null;
  mobile: boolean;
  net: string | null;
};
/** Un toque en un enlace a otra pantalla, a la espera de saber cómo se resolvió. */
type Pending = { t: number; path: string; committed?: number };

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/** La ruta sin identificadores: `/cuentas/[id]`. No viaja ningún dato del registro ni lo que se buscó. */
const routeOf = (path: string) => path.replace(UUID, "[id]").slice(0, 120);
const ms = (n: number) => (Number.isFinite(n) && n >= 0 ? Math.round(n) : null);
/** Sin petición de datos pasado este tiempo, el cambio se resolvió con lo que el navegador ya tenía. */
const WAIT = 15_000;

/** Lo que el servidor declara en `Server-Timing` (lo pone `updateSession`): validación de sesión y tiempo encendido. */
function serverSide(entry: PerformanceResourceTiming) {
  const find = (name: string) => entry.serverTiming?.find((s) => s.name === name)?.duration;
  const proxy = find("proxy");
  const up = find("up");
  return { proxy_ms: proxy == null ? null : ms(proxy), warm_s: up == null ? null : ms(up) };
}

/**
 * Mide lo que espera la persona en su dispositivo y lo guarda en `perf_samples` (función `perf_log`), para revisar la
 * velocidad con datos reales y no solo con los tiempos de la base. Tres casos: la carga completa de una página
 * (`load`), el cambio de pantalla que pide datos al servidor, del toque a la respuesta completa (`nav`), y el que se
 * resuelve con lo que el navegador ya tenía (`cache`). No pinta nada y un fallo al medir o al guardar nunca se nota.
 */
export function PerfBeacon() {
  const pathname = usePathname();
  const queue = useRef<Sample[]>([]);
  const pending = useRef<Pending[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (typeof PerformanceObserver === "undefined") return;
    const flush = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      const rows = queue.current.splice(0, 20);
      if (!rows.length || !navigator.onLine) return;
      try {
        void createClient().rpc("perf_log", { p_rows: rows }).then(() => undefined, () => undefined);
      } catch { /* medir nunca rompe la pantalla */ }
    };
    const push = (s: Omit<Sample, "mobile" | "net">) => {
      queue.current.push({
        ...s,
        mobile: window.matchMedia("(max-width: 767.98px)").matches,
        net: (navigator as Navigator & { connection?: { effectiveType?: string } }).connection?.effectiveType ?? null,
      });
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, 4000);
    };
    const drop = (p: Pending) => { pending.current = pending.current.filter((x) => x !== p); };

    // Carga completa de la página (abrir la app, recargar, entrar por un enlace).
    const onLoad = () => setTimeout(() => {
      const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      if (!nav) return;
      const total = ms((nav.loadEventEnd || nav.domComplete || performance.now()) - nav.startTime);
      if (total == null) return;
      push({ kind: "load", route: routeOf(location.pathname), total_ms: total, ttfb_ms: ms(nav.responseStart - nav.requestStart),
        fetch_ms: ms(nav.responseEnd - nav.startTime), ...serverSide(nav) });
    }, 0);
    if (document.readyState === "complete") onLoad();
    else window.addEventListener("load", onLoad, { once: true });

    // El toque que inicia un cambio de pantalla.
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      let url: URL;
      try { url = new URL(a.href); } catch { return; }
      if (url.origin !== location.origin || (url.pathname === location.pathname && url.search === location.search)) return;
      const p: Pending = { t: e.timeStamp, path: url.pathname };
      pending.current = [...pending.current.slice(-4), p];
      setTimeout(() => {
        if (!pending.current.includes(p)) return;
        drop(p);
        const total = p.committed == null ? null : ms(p.committed);
        if (total != null) push({ kind: "cache", route: routeOf(p.path), total_ms: total });
      }, WAIT);
    };
    document.addEventListener("click", onClick, true);

    // La petición de datos de ese cambio: termina cuando llegó la pantalla completa.
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as PerformanceResourceTiming[]) {
        if (!entry.name.includes("_rsc=")) continue;
        let path: string;
        try { path = new URL(entry.name).pathname; } catch { continue; }
        const p = pending.current.find((x) => x.path === path && entry.responseEnd >= x.t);
        if (!p) continue;
        drop(p);
        const total = ms(entry.responseEnd - p.t);
        if (total == null) continue;
        push({ kind: "nav", route: routeOf(path), total_ms: total, ttfb_ms: entry.requestStart > 0 ? ms(entry.responseStart - entry.requestStart) : null,
          fetch_ms: ms(entry.duration), ...serverSide(entry) });
      }
    });
    try { observer.observe({ type: "resource", buffered: false }); } catch { /* navegador sin esta medición */ }

    const onHide = () => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("load", onLoad);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("visibilitychange", onHide);
      observer.disconnect();
      flush();
    };
  }, []);

  // La pantalla cambió: se anota cuánto tardó en verse, por si no hubo petición de datos.
  useEffect(() => {
    const p = [...pending.current].reverse().find((x) => x.path === pathname && x.committed == null);
    if (p) p.committed = performance.now() - p.t;
  }, [pathname]);

  return null;
}
