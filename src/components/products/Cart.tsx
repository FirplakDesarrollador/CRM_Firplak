"use client";

import Link from "next/link";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { Check, Minus, Plus, ShoppingCart, Trash2, X } from "lucide-react";
import { formatNumber } from "@/lib/format";
import { TAX_RATE, formatPrice, shownPrice, taxNote, type PriceBookInfo } from "@/lib/products/price-format";
import { useCartPrices, usePriceChoice } from "./price-choice";
import { useT } from "@/lib/i18n/client";

// Selección de productos para cotizar («carrito»): el asesor va marcando productos mientras navega el catálogo y al
// final los convierte en una cotización. Vive en el dispositivo (no reserva inventario ni fija precios: el precio
// sale de la lista del cliente al crear la cotización).
export type CartItem = { id: string; name: string; code: string | null; qty: number };
type Cart = { owner: string | null; items: CartItem[] };

const KEY = "firplak:seleccion";
const EVENT = "firplak:seleccion";
const EMPTY: Cart = { owner: null, items: [] };
export const CART_MAX = 100;

let cache: { raw: string | null; value: Cart } = { raw: null, value: EMPTY };
function read(): Cart {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    return EMPTY;
  }
  if (raw === cache.raw) return cache.value;
  let value = EMPTY;
  try {
    const parsed = raw ? (JSON.parse(raw) as Cart) : EMPTY;
    if (Array.isArray(parsed.items)) value = { owner: parsed.owner ?? null, items: parsed.items.filter((i) => i && typeof i.id === "string" && Number(i.qty) > 0) };
  } catch {
    value = EMPTY;
  }
  cache = { raw, value };
  return value;
}
function write(next: Cart) {
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Sin almacenamiento (modo privado): la selección no se conserva.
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

/** La selección guardada, para leerla fuera de un componente (la cotización sin señal arranca con ella). */
export const readCart = () => read().items;
export const clearCart = () => write({ ...read(), items: [] });

/**
 * Sin señal no hay a quién pedirle precios ni páginas del CRM que abrir: la pantalla sin conexión entrega la lista
 * elegida, el precio de cada producto (de lo descargado) y qué hacer al cotizar.
 */
export type OfflineCart = {
  book: PriceBookInfo | null;
  account: { id: string; name: string } | null;
  price: (id: string) => number | null;
  onQuote: () => void;
};

export function useCart() {
  const cart = useSyncExternalStore(subscribe, read, () => EMPTY);
  return {
    items: cart.items,
    count: cart.items.length,
    has: (id: string) => cart.items.some((i) => i.id === id),
    add(item: Omit<CartItem, "qty">, qty = 1) {
      const current = read();
      const found = current.items.find((i) => i.id === item.id);
      if (!found && current.items.length >= CART_MAX) return false;
      write({ ...current, items: found ? current.items.map((i) => (i.id === item.id ? { ...i, qty: i.qty + qty } : i)) : [...current.items, { ...item, qty }] });
      return true;
    },
    setQty(id: string, qty: number) {
      const current = read();
      write({ ...current, items: current.items.map((i) => (i.id === id ? { ...i, qty: Math.max(1, Math.round(qty) || 1) } : i)) });
    },
    remove(id: string) {
      const current = read();
      write({ ...current, items: current.items.filter((i) => i.id !== id) });
    },
    clear() {
      write({ ...read(), items: [] });
    },
  };
}

/** Botón «agregar a la selección» de un producto. `compact`: solo el ícono (fila de la lista). */
export function AddToCart({ id, name, code, compact = false, className }: { id: string; name: string; code: string | null; compact?: boolean; className?: string }) {
  const t = useT();
  const cart = useCart();
  const inCart = cart.has(id);
  const label = inCart ? `${t("En la selección: agregar otra unidad de")} ${name}` : `${t("Agregar a la selección")}: ${name}`;
  return (
    <button type="button" aria-label={label} title={compact ? (inCart ? t("En la selección") : t("Agregar a la selección")) : undefined}
      className={className ?? (compact ? "shrink-0 rounded-full p-0.5 text-muted transition hover:text-ink" : "btn")}
      onClick={() => cart.add({ id, name, code })}>
      {inCart ? <Check size={compact ? 14 : 15} className="text-success" /> : <Plus size={compact ? 14 : 15} />}
      {!compact && <span>{inCart ? t("En la selección") : t("Agregar a la selección")}</span>}
    </button>
  );
}

/**
 * Botón flotante «Selección (n)» y su panel: cantidades, quitar, vaciar y «Convertir en cotización». Solo aparece
 * cuando hay productos elegidos. La selección es de quien la armó: con otro usuario en el mismo equipo, empieza vacía.
 */
export function CartButton({ userId, offline }: { userId: string; offline?: OfflineCart }) {
  const t = useT();
  const cart = useCart();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const current = read();
    if (current.owner !== userId) write({ owner: userId, items: current.owner === null ? current.items : [] });
  }, [userId]);
  // Con una lista elegida en Productos, la selección muestra valores: el precio de cada producto en esa lista.
  const choice = usePriceChoice();
  const prices = useCartPrices(offline ? null : choice?.book.id ?? null, cart.items.map((i) => i.id));
  if (cart.count === 0) return null;
  const units = cart.items.reduce((n, i) => n + i.qty, 0);
  const book = offline ? offline.book : choice && prices ? choice.book : null;
  const priceOf = (id: string) => (offline ? (book ? offline.price(id) : null) : book && prices && prices[id] !== undefined ? prices[id] : null);
  const net = cart.items.reduce((sum, i) => sum + (priceOf(i.id) ?? 0) * i.qty, 0);
  const missing = book ? cart.items.filter((i) => priceOf(i.id) === null).length : 0;
  const money = (value: number) => (book ? formatPrice(value, book.currency) : "");
  // Lo que se ve en el botón y en cada renglón: con IVA en B2C, antes de IVA en las demás listas.
  const shownTotal = book ? shownPrice(net, book) : 0;
  const account = offline ? offline.account : choice?.account ?? null;

  return (
    <>
      <button type="button" className="btn btn-primary cart-fab fixed bottom-[calc(env(safe-area-inset-bottom)+5.25rem)] right-4 z-40 shadow-[var(--shadow-lg)] max-md:left-4 max-md:justify-start md:bottom-6 md:right-6"
        aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        <ShoppingCart size={20} /> {t("Selección")} <span className="badge" data-testid="seleccion-cuenta">{cart.count}</span>
        {book && net > 0 && <span className="num ml-auto pl-2 font-semibold" data-testid="seleccion-total">{money(shownTotal)}</span>}
      </button>
      {/* En el celular es una hoja que sube desde abajo y nunca pasa del alto de la pantalla: encabezado y botones
          quedan fijos y solo se desplaza la lista. Cada producto va apilado: nombre a lo ancho, y debajo precio y cantidad. */}
      <dialog ref={dialog} aria-label={t("Productos seleccionados")}
        className="m-auto w-[min(44rem,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border border-line bg-bg p-0 text-ink shadow-[var(--shadow-lg)] backdrop:bg-black/40 max-md:mb-0 max-md:w-full max-md:max-w-none max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0">
        <div className="flex max-h-[min(90dvh,calc(100dvh-env(safe-area-inset-top)-0.75rem))] flex-col" data-testid="seleccion-panel">
        <div className="flex flex-none items-start justify-between gap-3 border-b border-line px-5 py-4 max-md:px-4 max-md:py-3">
          <div className="min-w-0">
            <h2 className="text-lg font-medium">{t("Productos seleccionados")}</h2>
            <p className="text-sm text-muted">{formatNumber(cart.count)} {t("productos")} · {formatNumber(units)} {t("unidades")}</p>
            {book && <p className="mt-0.5 text-sm text-muted" data-testid="seleccion-lista">{account && <>{t("Cliente")}: <span className="text-ink">{account.name}</span> · </>}{book.name} · {t(taxNote(book))}</p>}
          </div>
          <button type="button" className="btn btn-icon btn-ghost flex-none" aria-label={t("Cerrar")} onClick={() => dialog.current?.close()}><X size={20} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <ul className="divide-y divide-[var(--border)]">
          {cart.items.map((i) => {
            const price = priceOf(i.id);
            return (
            <li key={i.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 gap-y-2 px-5 py-3.5 max-md:px-4 md:flex md:items-center md:gap-3" data-testid="seleccion-fila">
              <div className="min-w-0 md:flex-1">
                <p className="text-base font-medium leading-snug">{i.name}</p>
                {i.code && <p className="mt-0.5 break-all text-sm text-muted">{i.code}</p>}
                {book && <p className="num mt-0.5 text-sm text-muted max-md:hidden">{price === null ? t("Sin precio en esta lista") : <>{money(shownPrice(price, book))} {t("c/u")} · <span className="font-semibold text-ink">{money(shownPrice(price * i.qty, book))}</span></>}</p>}
              </div>
              <button type="button" className="btn btn-icon btn-ghost shrink-0 text-danger max-md:-mr-2 max-md:-mt-1.5 md:order-last" aria-label={`${t("Quitar de la selección")}: ${i.name}`} onClick={() => cart.remove(i.id)}><Trash2 size={17} /></button>
              <div className="col-span-2 flex items-center justify-between gap-3 md:shrink-0">
                {book
                  ? <p className="num min-w-0 leading-tight md:hidden">{price === null
                      ? <span className="text-sm text-muted">{t("Sin precio en esta lista")}</span>
                      : <><span className="block text-base font-semibold">{money(shownPrice(price * i.qty, book))}</span><span className="block text-xs text-muted">{money(shownPrice(price, book))} {t("c/u")}</span></>}</p>
                  : <span className="md:hidden" />}
                <div className="flex shrink-0 items-center gap-1.5">
                  <button type="button" className="btn btn-icon" aria-label={`${t("Una menos de")} ${i.name}`} disabled={i.qty <= 1} onClick={() => cart.setQty(i.id, i.qty - 1)}><Minus size={16} /></button>
                  <input type="number" min={1} inputMode="numeric" className="input num h-10 w-20 text-center text-base font-medium max-md:w-16" aria-label={`${t("Cantidad de")} ${i.name}`}
                    value={i.qty} onChange={(e) => cart.setQty(i.id, Number(e.target.value))} />
                  <button type="button" className="btn btn-icon" aria-label={`${t("Una más de")} ${i.name}`} onClick={() => cart.setQty(i.id, i.qty + 1)}><Plus size={16} /></button>
                </div>
              </div>
            </li>
            );
          })}
        </ul>
        <p className="border-t border-line px-5 py-3 text-sm text-muted max-md:px-4 max-md:text-xs">
          {offline
            ? t("El precio lo pone la lista del cliente al crear la cotización: se elige en el siguiente paso. Seleccionar no reserva inventario.")
            : t("El precio lo pone la lista del cliente al crear la cotización o el pedido. «Hacer pedido» es para cuando el cliente ya lo confirmó: no pasa por cotización ni entra al pronóstico. Seleccionar no reserva inventario.")}
        </p>
        </div>
        {book && net > 0 && (
          <dl className="flex-none space-y-1 border-t border-line px-5 py-3 text-[0.95rem] max-md:px-4 max-md:py-2.5" data-testid="seleccion-totales">
            {!book.withTax && <div className="flex justify-between gap-3 text-muted"><dt>{t("Subtotal antes de IVA")}</dt><dd className="num">{money(net)}</dd></div>}
            {!book.withTax && book.currency === "COP" && <div className="flex justify-between gap-3 text-muted"><dt>{t("IVA")} {TAX_RATE} %</dt><dd className="num">{money(net * TAX_RATE / 100)}</dd></div>}
            <div className="flex justify-between gap-3 text-lg font-semibold">
              <dt>{t("Total")}{book.withTax && <span className="ml-1.5 text-sm font-normal text-muted">{t("IVA incluido")}</span>}</dt>
              <dd className="num">{money(book.currency === "COP" ? net * (1 + TAX_RATE / 100) : net)}</dd>
            </div>
            {missing > 0 && <p className="text-sm text-muted">{formatNumber(missing)} {t("sin precio en esta lista: no suman ni entran a la cotización.")}</p>}
          </dl>
        )}
        <div className="flex flex-none flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-4 max-md:flex-col-reverse max-md:items-stretch max-md:px-4 max-md:pb-[max(0.75rem,env(safe-area-inset-bottom))] max-md:pt-3">
          <button type="button" className="btn btn-ghost" onClick={() => { cart.clear(); dialog.current?.close(); }}>{t("Vaciar")}</button>
          {offline ? (
            <button type="button" className="btn btn-primary" data-testid="seleccion-cotizar" onClick={() => { dialog.current?.close(); offline.onQuote(); }}>{t("Convertir en cotización")}</button>
          ) : (
          <div className="flex flex-wrap items-center gap-2 max-md:grid max-md:grid-cols-1">
            <Link href={`/cotizaciones/nueva?seleccion=1${account ? `&cuenta=${account.id}` : ""}`} className="btn btn-primary" onClick={() => dialog.current?.close()}>{t("Convertir en cotización")}</Link>
            <Link href={`/pedidos/nuevo?seleccion=1${account ? `&account=${account.id}` : ""}`} className="btn btn-order" onClick={() => dialog.current?.close()}>{t("Hacer pedido")}</Link>
          </div>
          )}
        </div>
        </div>
      </dialog>
    </>
  );
}

/** Deja espacio al final de la página en el celular, para que el botón de la selección no tape la paginación de la lista. */
export function CartSpacer() {
  const cart = useCart();
  return cart.count > 0 ? <div aria-hidden className="h-20 md:hidden" data-testid="seleccion-espacio" /> : null;
}

/**
 * En el formulario de cotización nueva: avisa qué productos de la selección entrarán al guardar y los envía con el
 * formulario. Sin selección, no muestra nada.
 */
export function CartField({ target = "quote" }: { target?: "quote" | "order" }) {
  const t = useT();
  const cart = useCart();
  if (cart.count === 0) return null;
  return (
    <section className="card p-4" aria-label={t("Productos seleccionados")}>
      <input type="hidden" name="_cart" value={JSON.stringify(cart.items.map((i) => ({ id: i.id, qty: i.qty })))} />
      <p className="font-medium">{t("Al guardar se agregan los productos de tu selección")} <span className="badge">{cart.count}</span></p>
      <ul className="mt-2 grid gap-x-6 gap-y-0.5 text-sm sm:grid-cols-2">
        {cart.items.map((i) => <li key={i.id} className="flex justify-between gap-3"><span className="min-w-0 truncate">{i.name}</span><span className="num shrink-0 text-muted">× {formatNumber(i.qty)}</span></li>)}
      </ul>
      <p className="mt-2 text-xs text-muted">{t("Cada uno entra con el precio de la lista de la cuenta que elijas; los que no tengan precio en esa lista no se agregan.")}
        {target === "order" && <> {t("Este pedido va directo, sin cotización ni oportunidad: no cuenta en el pronóstico.")}</>}</p>
    </section>
  );
}

/** En la cotización recién creada desde la selección: la vacía (ya cumplió su propósito). */
export function CartCleared() {
  useEffect(() => {
    write({ ...read(), items: [] });
  }, []);
  return null;
}
