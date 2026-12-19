"use client";

import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { CartButton, CartSpacer } from "@/components/products/Cart";
import { usePriceChoice, writePriceChoice } from "@/components/products/price-choice";
import { SwipeRow } from "@/components/products/SwipeRow";
import { useT } from "@/lib/i18n/client";
import { bookPrice, defaultBook, priceFor, priceIndex, type PriceResult } from "@/lib/offline/prices";
import type { OfflineBook, OfflineSnapshot } from "@/lib/offline/types";
import { formatPrice, shownPrice, taxNote, type PriceBookInfo } from "@/lib/products/price-format";
import { EmptyRow, matches, SearchBox } from "./parts";
import { go } from "./route";

const LIMIT = 60;
/** Clientes que muestra el buscador a la vez. */
const CLIENTS = 6;

/** La lista como la entiende la selección (la misma forma que en línea): B2C se muestra con el IVA incluido. */
export const bookInfo = (b: OfflineBook): PriceBookInfo =>
  ({ id: b.id, name: b.name, currency: b.currency, market: b.market, withTax: b.channel === "Canal B2C" });

/**
 * Catálogo sin señal, con el mismo recorrido que en línea: se elige la lista, se arma la selección y el cliente se
 * pone al cotizar. Ver los precios de un cliente (su lista propia, si la tiene) es una búsqueda opcional.
 */
export function OfflineProducts({ snapshot, selection, userId }: { snapshot: OfflineSnapshot; selection: string | null; userId: string | null }) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [clientQuery, setClientQuery] = useState("");
  const index = useMemo(() => priceIndex(snapshot.prices), [snapshot.prices]);
  const lists = useMemo(() => snapshot.price_books.filter((b) => !b.is_client_list), [snapshot.price_books]);

  // Sin nada elegido en esta pantalla vale lo último que se eligió, aquí o en línea.
  const saved = usePriceChoice();
  const wanted = selection ?? (saved ? (saved.account ? `a:${saved.account.id}` : `l:${saved.book.id}`) : null);
  const account = wanted?.startsWith("a:") ? snapshot.accounts.find((a) => a.id === wanted.slice(2)) : undefined;
  const list = wanted?.startsWith("l:") ? lists.find((b) => b.id === wanted.slice(2)) : undefined;
  const book = account ? defaultBook(account, snapshot.price_books) : list ?? null;
  const info = book ? bookInfo(book) : null;
  const price = (productId: string): PriceResult | null =>
    account ? priceFor(account, productId, snapshot.price_books, index) : list ? bookPrice(list, productId, index) : null;

  // Lo elegido se recuerda en el dispositivo: lo usan la selección y la cotización.
  const bookId = book?.id ?? null;
  const accountId = account?.id ?? null;
  useEffect(() => {
    if (!selection) return;
    writePriceChoice(book ? { book: bookInfo(book), account: account ? { id: account.id, name: account.name } : null } : null);
    // Solo cuando cambia lo elegido.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, bookId, accountId]);

  const clients = clientQuery.trim() ? snapshot.accounts.filter((a) => matches(clientQuery, a.name)) : [];
  const found = snapshot.products.filter((p) => matches(query, p.name, p.product_code, p.family));
  const shown = found.slice(0, LIMIT);

  return (
    <>
      <section className="card flex flex-col gap-3 p-4" id="precios-para" aria-label={t("Precios para")}>
        <div>
          <p className="label">{t("Lista de precios")}</p>
          {lists.length === 0
            ? <p className="text-sm text-muted">{t("No hay listas de precios descargadas.")}</p>
            : (
              <div className="flex flex-wrap gap-2" role="group" aria-label={t("Lista de precios")}>
                {lists.map((b) => {
                  const active = !account && list?.id === b.id;
                  return (
                    <button key={b.id} type="button" data-testid="lista-precios" aria-pressed={active}
                      className={`btn ${active ? "btn-primary" : ""}`} onClick={() => go({ p: `l:${b.id}` })}>
                      {b.name} <span className="text-xs opacity-70">{b.currency}</span>
                    </button>
                  );
                })}
              </div>
            )}
        </div>
        {account ? (
          <p className="flex items-center gap-2 text-sm" data-testid="precios-cliente">
            <span className="min-w-0 flex-1">{t("Precios de")} <span className="font-semibold">{account.name}</span></span>
            <button type="button" className="btn btn-sm btn-ghost flex-none" onClick={() => { go({ p: null }); writePriceChoice(null); }}>
              <X size={14} aria-hidden="true" /> {t("Quitar cliente")}
            </button>
          </p>
        ) : snapshot.accounts.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted">{t("Ver los precios de un cliente")}</summary>
            <div className="mt-2">
              <SearchBox id="buscar-cliente-precios" label={t("Buscar cliente por nombre")} value={clientQuery} onChange={setClientQuery} />
              {clientQuery.trim() !== "" && (
                <ul className="mt-1 divide-y divide-[var(--border)]">
                  {clients.length === 0 && <li className="py-3 text-muted">{t("Ningún cliente coincide con la búsqueda.")}</li>}
                  {clients.slice(0, CLIENTS).map((a) => (
                    <li key={a.id}>
                      <button type="button" className="w-full py-2.5 text-left font-medium" onClick={() => { setClientQuery(""); go({ p: `a:${a.id}` }); }}>{a.name}</button>
                    </li>
                  ))}
                  {clients.length > CLIENTS && <li className="py-2 text-xs text-muted">{t("Mostrando")} {CLIENTS} {t("de")} {clients.length}. {t("Escribe para buscar.")}</li>}
                </ul>
              )}
            </div>
          </details>
        )}
        <SearchBox id="buscar-producto" label={t("Buscar producto por nombre o referencia")} value={query} onChange={setQuery} />
      </section>

      {account && !book && <Alert tone="warning">{t("Este cliente no tiene una lista de precios que le aplique. Elige una lista para ver precios.")}</Alert>}
      {info ? (
        <p className="text-sm text-muted" role="status">
          {t("Lista de precios")}: <span className="font-semibold text-ink">{info.name}</span> · {info.currency} · {t(taxNote(info))}
          {account && book?.is_client_list ? ` · ${t("propia del cliente")}` : ""}
        </p>
      ) : !account && <p className="text-sm text-muted" role="status">{t("Elige una lista para ver los precios. Para agregar un producto a tu selección, toca «+» o desliza la fila.")}</p>}

      <section className="card">
        <ul className="lista-filas">
          {snapshot.products.length === 0 && <EmptyRow>{t("No hay productos activos.")}</EmptyRow>}
          {snapshot.products.length > 0 && found.length === 0 && <EmptyRow>{t("Ningún producto coincide con la búsqueda.")}</EmptyRow>}
          {shown.map((p) => {
            const result = price(p.id);
            return (
              <SwipeRow key={p.id} id={p.id} name={p.name} code={p.product_code}>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold [overflow-wrap:anywhere]">{p.name}</p>
                  <p className="mt-0.5 text-xs text-muted">{[p.product_code, p.family].filter(Boolean).join(" · ")}</p>
                </div>
                {info && (
                  <div className="flex flex-none flex-col items-end gap-1 text-right">
                    {result ? (
                      <>
                        <span className="num font-semibold" data-testid="precio-producto">{formatPrice(shownPrice(result.unit_price, info), result.currency)}</span>
                        {result.source === "canal" && <span className="badge badge-info">{t("Precio de canal")}</span>}
                      </>
                    ) : (
                      <span className="text-xs text-muted">{t("Sin precio en esta lista")}</span>
                    )}
                  </div>
                )}
              </SwipeRow>
            );
          })}
        </ul>
        {found.length > shown.length && (
          <p className="border-t border-line px-4 py-3 text-center text-xs text-muted">
            {t("Mostrando")} {shown.length} {t("de")} {found.length}. {t("Escribe para buscar.")}
          </p>
        )}
      </section>
      <CartSpacer />
      {userId && (
        <CartButton
          userId={userId}
          offline={{
            book: info,
            account: account ? { id: account.id, name: account.name } : null,
            price: (id) => price(id)?.unit_price ?? null,
            onQuote: () => go({ f: "cotizacion", e: null, s: "1" }, true),
          }}
        />
      )}
    </>
  );
}
