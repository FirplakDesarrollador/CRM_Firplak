"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { PriceBookInfo } from "@/lib/products/price-format";

// Con qué lista de precios (y para qué cliente) está armando su selección el asesor. Vive en el dispositivo, junto a
// la selección: Productos la recuerda entre visitas y el panel de la selección la usa para mostrar valores.
export type PriceChoice = { book: PriceBookInfo; account: { id: string; name: string } | null };

const KEY = "firplak:precios";
const EVENT = "firplak:precios";

let cache: { raw: string | null; value: PriceChoice | null } = { raw: null, value: null };
export function readPriceChoice(): PriceChoice | null {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    return null;
  }
  if (raw === cache.raw) return cache.value;
  let value: PriceChoice | null = null;
  try {
    const parsed = raw ? (JSON.parse(raw) as PriceChoice) : null;
    if (parsed?.book?.id) value = { book: parsed.book, account: parsed.account?.id ? parsed.account : null };
  } catch {
    value = null;
  }
  cache = { raw, value };
  return value;
}
export function writePriceChoice(next: PriceChoice | null) {
  try {
    if (next) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch {
    // Sin almacenamiento (modo privado): la elección no se conserva.
  }
  window.dispatchEvent(new Event(EVENT));
}
function subscribe(notify: () => void) {
  window.addEventListener(EVENT, notify);
  window.addEventListener("storage", notify);
  return () => {
    window.removeEventListener(EVENT, notify);
    window.removeEventListener("storage", notify);
  };
}

export function usePriceChoice() {
  return useSyncExternalStore(subscribe, readPriceChoice, () => null);
}

/** Precio (antes de IVA) de cada producto de la selección en la lista elegida; null mientras no hay lista o no ha llegado. */
export function useCartPrices(bookId: string | null, ids: string[]) {
  const key = bookId && ids.length ? `${bookId}|${[...ids].sort().join(",")}` : "";
  const [state, setState] = useState<{ key: string; prices: Record<string, number> } | null>(null);
  useEffect(() => {
    if (!key) return;
    const [lista, list] = key.split("|");
    const ctrl = new AbortController();
    fetch(`/api/productos/precios?lista=${lista}&ids=${list}`, { signal: ctrl.signal, cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: { prices: Record<string, number> }) => setState({ key, prices: d.prices ?? {} }))
      .catch(() => { /* cancelada o sin acceso a la lista: la selección se muestra sin valores */ });
    return () => ctrl.abort();
  }, [key]);
  return state && state.key === key ? state.prices : null;
}
