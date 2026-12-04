"use client";

import { useEffect, useRef } from "react";

/**
 * Efectos de la sala de mando (Indicadores). Son adorno y nada depende de ellos:
 * - la barra de filtros se queda pegada justo debajo de la cabecera de la app (mide su alto);
 * - con mouse, una luz sigue al cursor dentro de cada panel (en el celular no hay cursor y no se hace nada);
 * - en pantallas anchas, puntos de luz titilan despacio en el fondo; con «menos movimiento» o vidrio sólido, no.
 */
export function SalaEfectos() {
  const lienzo = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const sala = document.querySelector<HTMLElement>(".sala");
    if (!sala) return;
    const cabecera = document.querySelector("header.shell-bar");
    const medir = () => sala.style.setProperty("--sala-tope", `${Math.round(cabecera?.getBoundingClientRect().height ?? 0) + 8}px`);
    medir();
    const ro = typeof ResizeObserver === "undefined" || !cabecera ? null : new ResizeObserver(medir);
    if (cabecera) ro?.observe(cabecera);

    const fino = window.matchMedia("(hover: hover) and (pointer: fine)");
    const mover = (e: PointerEvent) => {
      if (!fino.matches) return;
      const panel = (e.target as Element).closest?.<HTMLElement>(".glass, .card");
      if (!panel || !sala.contains(panel)) return;
      const caja = panel.getBoundingClientRect();
      panel.style.setProperty("--mx", `${Math.round(e.clientX - caja.left)}px`);
      panel.style.setProperty("--my", `${Math.round(e.clientY - caja.top)}px`);
    };
    sala.addEventListener("pointermove", mover, { passive: true });
    return () => { ro?.disconnect(); sala.removeEventListener("pointermove", mover); };
  }, []);

  useEffect(() => {
    const el = lienzo.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    const ancho = window.matchMedia("(min-width: 768px)");
    const quieto = window.matchMedia("(prefers-reduced-motion: reduce)");
    // Posiciones fijas (no al azar): el cielo es el mismo en cada visita.
    const estrellas = Array.from({ length: 110 }, (_, i) => {
      const a = Math.sin(i * 12.9898) * 43758.5453, b = Math.sin(i * 78.233) * 12543.123, c = Math.sin(i * 39.425) * 9631.77;
      return { x: a - Math.floor(a), y: b - Math.floor(b), r: 0.5 + (c - Math.floor(c)) * 1.1, fase: i * 1.7, paso: 0.25 + (a - Math.floor(a)) * 0.5 };
    });
    let cuadro = 0, ultimo = 0;
    const activo = () => ancho.matches && !quieto.matches && document.documentElement.dataset.glass !== "solid";
    const pintar = (t: number) => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = window.innerWidth, h = window.innerHeight;
      if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) { el.width = Math.round(w * dpr); el.height = Math.round(h * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      for (const s of estrellas) {
        ctx.globalAlpha = 0.18 + 0.5 * (0.5 + 0.5 * Math.sin(s.fase + (t / 1000) * s.paso));
        ctx.fillStyle = "#cfe9fb";
        ctx.beginPath();
        ctx.arc(s.x * w, s.y * h, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    const ciclo = (t: number) => {
      cuadro = requestAnimationFrame(ciclo);
      // Titila despacio: con unos 12 cuadros por segundo basta.
      if (t - ultimo < 80 || document.hidden) return;
      ultimo = t;
      pintar(t);
    };
    const arrancar = () => {
      cancelAnimationFrame(cuadro);
      if (activo()) cuadro = requestAnimationFrame(ciclo); else ctx.clearRect(0, 0, el.width, el.height);
    };
    arrancar();
    ancho.addEventListener("change", arrancar);
    quieto.addEventListener("change", arrancar);
    return () => { cancelAnimationFrame(cuadro); ancho.removeEventListener("change", arrancar); quieto.removeEventListener("change", arrancar); };
  }, []);

  return <canvas ref={lienzo} className="sala-cielo" aria-hidden="true" />;
}
