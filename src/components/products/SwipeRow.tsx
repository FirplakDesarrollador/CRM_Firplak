"use client";

import { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { useT } from "@/lib/i18n/client";
import { useCart } from "./Cart";

const ACTION_PX = 96;
const START_PX = 10;
const CLOSE_EVENT = "firplak:fila-desliza";

/**
 * Fila de producto en el celular: se desliza hacia la izquierda para agregarla a la selección sin entrar a la ficha
 * (hacia la derecha no: en el iPhone ese gesto es «volver»). Deslizar un poco deja a la vista «Agregar +1» (y «Quitar»
 * si ya está en la selección); deslizar más de la mitad de la fila la agrega de una vez. El gesto es un atajo: el
 * botón «+» de la fila hace lo mismo con un toque y con lector de pantalla.
 */
export function SwipeRow({ id, name, code, children }: { id: string; name: string; code: string | null; children: React.ReactNode }) {
  const t = useT();
  const cart = useCart();
  const qty = cart.items.find((item) => item.id === id)?.qty ?? 0;
  const row = useRef<HTMLLIElement>(null);
  const face = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // Lo último que se sabe de la fila, para el gesto (que vive fuera del render).
  const live = useRef({ open, width: ACTION_PX, add: () => {} });
  const add = () => { cart.add({ id, name, code }); };

  /** Pone la cara de la fila en `x` (0 = cerrada, negativo = corrida a la izquierda) y destapa ese ancho de acciones. */
  const place = (x: number) => {
    if (face.current) face.current.style.transform = x ? `translateX(${x}px)` : "";
    row.current?.style.setProperty("--abierto", `${-x}px`);
  };
  const settle = (next: boolean) => {
    place(next ? -live.current.width : 0);
    setOpen(next);
    if (next) window.dispatchEvent(new CustomEvent(CLOSE_EVENT, { detail: id }));
  };

  useEffect(() => {
    live.current = { open, width: qty > 0 ? ACTION_PX * 2 : ACTION_PX, add };
  });

  useEffect(() => {
    const el = face.current;
    const li = row.current;
    if (!el || !li) return;
    let start: { x: number; y: number; base: number } | null = null;
    let dragging = false;
    let moved = false;
    let x = 0;
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      start = { x: e.clientX, y: e.clientY, base: live.current.open ? -live.current.width : 0 };
      dragging = false;
      moved = false;
    };
    const move = (e: PointerEvent) => {
      if (!start) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!dragging) {
        if (Math.abs(dy) > START_PX && Math.abs(dy) >= Math.abs(dx)) { start = null; return; }
        if (Math.abs(dx) < START_PX || Math.abs(dx) < Math.abs(dy) * 1.2) return;
        dragging = true;
        moved = true;
        li.setAttribute("data-arrastre", "");
        try { el.setPointerCapture(e.pointerId); } catch { /* el puntero ya no existe */ }
      }
      x = Math.max(-li.clientWidth, Math.min(0, start.base + dx));
      place(x);
    };
    const up = () => {
      if (!start) return;
      start = null;
      if (!dragging) return;
      dragging = false;
      li.removeAttribute("data-arrastre");
      // Más de la mitad de la fila: se agrega de una vez y la fila vuelve a su sitio.
      if (-x > li.clientWidth * 0.55) { live.current.add(); settle(false); }
      else settle(-x > live.current.width / 2);
    };
    // El toque que terminó un deslizamiento, o el que cierra la fila abierta, no debe además entrar al producto.
    const click = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest(".fila-acciones, .fila-mas")) return;
      if (moved || live.current.open) {
        e.preventDefault();
        e.stopPropagation();
        if (!moved) settle(false);
        moved = false;
      }
    };
    const others = (e: Event) => { if ((e as CustomEvent).detail !== id && live.current.open) settle(false); };
    // Con mouse, arrastrar el nombre (un enlace) inicia el «arrastrar y soltar» del navegador y corta el gesto.
    const noDrag = (e: Event) => e.preventDefault();
    el.addEventListener("dragstart", noDrag);
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    li.addEventListener("click", click, true);
    window.addEventListener(CLOSE_EVENT, others);
    return () => {
      el.removeEventListener("dragstart", noDrag);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      li.removeEventListener("click", click, true);
      window.removeEventListener(CLOSE_EVENT, others);
    };
    // El gesto se arma una vez por fila; lo que cambia lo lee de `live`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  return (
    <li ref={row} className="fila-lista fila-desliza" data-fila data-abierta={open || undefined} data-testid="fila-producto">
      <div className="fila-acciones" inert={!open}>
        <button type="button" className="agregar" data-testid="desliza-agregar" onClick={() => { add(); settle(false); }}>
          {t("Agregar")} +1
        </button>
        {qty > 0 && (
          <button type="button" className="quitar" data-testid="desliza-quitar" onClick={() => { cart.remove(id); settle(false); }}>
            {t("Quitar")}
          </button>
        )}
      </div>
      <div ref={face} className="fila-cara">
        {children}
        <button type="button" className="fila-mas" data-testid="fila-agregar" data-en-seleccion={qty > 0 || undefined} onClick={add}
          aria-label={qty > 0 ? `${t("En la selección: agregar otra unidad de")} ${name}` : `${t("Agregar a la selección")}: ${name}`}>
          {qty > 0 ? <span className="num">×{qty}</span> : <Plus size={20} aria-hidden />}
        </button>
      </div>
    </li>
  );
}
