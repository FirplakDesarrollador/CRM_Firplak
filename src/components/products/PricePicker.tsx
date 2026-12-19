"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, ChevronDown, Tag, X } from "lucide-react";
import { useT } from "@/lib/i18n/client";
import { LookupInput } from "@/components/records/LookupInput";
import { taxNote, type PriceBookInfo } from "@/lib/products/price-format";
import { readPriceChoice, writePriceChoice } from "./price-choice";

/**
 * «Precios» en Productos: elegir con qué lista se muestran, por lista o por cliente (al elegir cliente el CRM pone
 * la lista que le corresponde, la misma de su cotización). Solo ofrece las listas de los canales del asesor. La
 * elección se recuerda en el dispositivo y la usa la selección de productos.
 */
export function PricePicker({ books, book, account, onlyPriced }: {
  books: PriceBookInfo[];
  book: PriceBookInfo | null;
  account: { id: string; name: string } | null;
  onlyPriced: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const search = useSearchParams();
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // El panel se abre hacia donde quepa: el botón puede quedar a la izquierda o a la derecha del encabezado.
  // Se calcula cuánto correrlo para que quede completo dentro de la pantalla, con 16 px de margen (en el celular
  // el botón ocupa casi todo el ancho y el panel no cabe alineado a ninguno de sus bordes).
  const [shift, setShift] = useState(0);
  const toggle = () => {
    const rect = box.current?.getBoundingClientRect();
    if (rect) {
      const width = Math.min(352, window.innerWidth - 32);
      setShift(Math.max(16 - rect.left, Math.min(0, window.innerWidth - 16 - width - rect.left)));
    }
    setOpen((v) => !v);
  };
  const chosenInUrl = search.has("lista") || search.has("cliente");

  const hrefWith = (patch: Record<string, string | null>) => {
    const qs = new URLSearchParams(search.toString());
    qs.delete("page");
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) qs.delete(k);
      else qs.set(k, v);
    }
    const s = qs.toString();
    return s ? `/productos?${s}` : "/productos";
  };

  // Lo elegido queda recordado; al volver a Productos sin elección en la dirección, se retoma.
  useEffect(() => {
    if (book) {
      writePriceChoice({ book, account });
      return;
    }
    if (chosenInUrl) return;
    const saved = readPriceChoice();
    if (!saved) return;
    if (saved.account) router.replace(hrefWith({ cliente: saved.account.id, lista: null }));
    else if (books.some((b) => b.id === saved.book.id)) router.replace(hrefWith({ lista: saved.book.id, cliente: null }));
    else writePriceChoice(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al cambiar la lista mostrada
  }, [book?.id, account?.id]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  const go = (patch: Record<string, string | null>) => {
    setOpen(false);
    router.push(hrefWith(patch));
  };
  const clear = () => {
    writePriceChoice(null);
    go({ lista: null, cliente: null, conprecio: null });
  };

  if (books.length === 0) return null;
  return (
    <>
      <div ref={box} className="relative">
        <button type="button" className={`btn max-w-full ${book ? "border-brand" : ""}`} aria-haspopup="dialog" aria-expanded={open}
          data-testid="precios-selector" onClick={toggle}>
          <Tag size={16} className="shrink-0" />
          <span className="text-muted">{t("Precios")}</span>
          <span className="min-w-0 truncate font-semibold">{book ? (account ? account.name : book.name) : t("Elige una lista o un cliente")}</span>
          {book && <span className="shrink-0 text-xs text-muted">· {book.currency} {t(taxNote(book))}</span>}
          <ChevronDown size={15} className="shrink-0 text-muted" />
        </button>
        {open && (
          <div role="dialog" aria-label={t("Elegir lista de precios")}
            className={`absolute z-30 mt-2 w-[min(22rem,calc(100vw-2rem))] rounded-2xl border border-line bg-bg p-3 shadow-[var(--shadow-lg)]`} style={{ left: shift }}>
            <p className="px-1 pb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{t("Por cliente")}</p>
            <LookupInput name="_cliente_precios" object="accounts" initial={account ? { id: account.id, label: account.name } : null}
              placeholder={t("Buscar cliente…")}
              onChange={(value) => (value ? go({ cliente: value.id, lista: null }) : clear())} />
            {account && book && <p className="px-1 pt-1.5 text-xs text-muted">{t("Lista de este cliente")}: <span className="text-ink">{book.name}</span></p>}
            {account && !book && <p className="px-1 pt-1.5 text-xs text-danger">{t("Este cliente no tiene una lista de precios que puedas ver.")}</p>}
            <p className="px-1 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-muted">{t("Por lista")}</p>
            <ul>
              {books.map((b) => {
                const active = !account && book?.id === b.id;
                return (
                  <li key={b.id}>
                    <button type="button" aria-pressed={active} onClick={() => go({ lista: b.id, cliente: null })}
                      className={`flex w-full items-center justify-between gap-3 rounded-xl px-2.5 py-2.5 text-left text-[0.95rem] ${active ? "bg-brand/10 font-semibold" : "hover:bg-ink/5"}`}>
                      <span className="min-w-0 truncate">{b.name}</span>
                      <span className="flex shrink-0 items-center gap-1.5 text-xs font-normal text-muted">{b.currency} · {t(taxNote(b))}{active && <Check size={15} className="text-brand" />}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {book && books.length > 1 && (
              <button type="button" className="btn btn-ghost btn-sm mt-2 w-full justify-center" onClick={clear}><X size={15} /> {t("Quitar precios")}</button>
            )}
          </div>
        )}
      </div>
      {book && (
        <Link href={hrefWith({ conprecio: onlyPriced ? null : "1" })} className={`btn ${onlyPriced ? "btn-primary" : ""}`} aria-pressed={onlyPriced}
          title={t("Solo los productos con precio en esta lista")}>
          {t("Solo con precio")}
        </Link>
      )}
    </>
  );
}
