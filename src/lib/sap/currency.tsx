"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import { formatCompactCurrency, formatCompactUsd, formatCurrency, formatMillions } from "@/lib/format";

/** Moneda en la que se leen las cifras del mercado internacional. Lo nacional siempre va en pesos. */
export type Currency = "USD" | "COP";

/** Cómo se escribe el dinero en los tableros de ventas, según la moneda elegida. */
export type Money = {
  usd: boolean;
  /** Con dólares: si el periodo de comparación también tiene TRM (si no, no hay crecimiento en dólares). */
  usdPrev: boolean;
  compact: (v: number | string | null | undefined) => string;
  full: (v: number | string | null | undefined) => string;
  /** Cifra grande con su unidad escrita: «3,684 Millones COP», «2.45 Millones USD», «350 Miles USD». */
  big: (v: number | string | null | undefined) => { value: string; unit: string };
};

const COP: Money = { usd: false, usdPrev: false, compact: formatCompactCurrency, full: (v) => formatCurrency(v), big: formatMillions };

function bigUsd(value: number | string | null | undefined) {
  const n = Number(value ?? 0), abs = Math.abs(n);
  const millions = abs >= 1e6;
  const shown = millions ? abs / 1e6 : abs / 1e3;
  const text = new Intl.NumberFormat("en-US", { maximumFractionDigits: shown >= 100 ? 0 : millions ? 2 : 1 }).format(shown);
  return { value: n < 0 ? `−${text}` : text, unit: millions ? "Millones USD" : "Miles USD" };
}

export function moneyOf(usd: boolean, usdPrev = true): Money {
  return usd ? { usd: true, usdPrev, compact: formatCompactUsd, full: (v) => formatCurrency(v, "USD"), big: bigUsd } : COP;
}

const MoneyContext = createContext<Money>(COP);
export const MoneyProvider = MoneyContext.Provider;
/** La moneda de los tableros de ventas donde se use; fuera de ellos, pesos. */
export const useMoney = () => useContext(MoneyContext);

// La moneda elegida viaja en la dirección de la página (la leen también las partes que arma el servidor). Para que
// los tableros cambien al instante y no cuando el servidor responde, el selector la anota aquí al tocarlo.
let chosen: Currency | null = null;
const listeners = new Set<() => void>();
export function chooseCurrency(next: Currency | null) {
  chosen = next;
  // Se recuerda para la próxima visita (la página la lee si la dirección no trae moneda).
  if (next) document.cookie = `crm_moneda=${next}; path=/; max-age=31536000; samesite=lax`;
  listeners.forEach((l) => l());
}
/** La moneda a mostrar: la que se acaba de elegir o, si no se ha tocado el selector, la que llegó con la página. */
export function useCurrency(fromPage: Currency): Currency {
  const now = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => chosen, () => null);
  return now ?? fromPage;
}
