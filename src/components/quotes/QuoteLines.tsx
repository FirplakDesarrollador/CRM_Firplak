"use client";

import { Fragment, useActionState, useEffect, useRef, useState } from "react";
import { ChevronRight, Minus, Plus, Trash2 } from "lucide-react";
import { addQuoteLine, removeQuoteLine, updateQuoteLine } from "@/lib/records/phase2-actions";
import { addOrderLine, removeOrderLine, updateOrderLine } from "@/lib/orders/actions";
import { LookupInput } from "@/components/records/LookupInput";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { AmountInput } from "@/components/ui/AmountInput";
import { formatCurrency, formatNumber } from "@/lib/format";
import { parseAmount, type FormState } from "@/lib/records/form";

import { Tr } from "@/components/ui/Tr";
import { useT } from "@/lib/i18n/client";
import { ConfirmSubmit } from "@/components/ui/ActionForm";
import { Fmt } from "@/components/ui/Fmt";
import { CatalogPicker } from "./CatalogPicker";
export type QuoteLine = {
  id: string;
  description: string | null;
  quantity: number;
  unit_price: number;
  discount: number;
  line_total: number;
  /** Producto que no está en la lista propia del cliente (precio de la lista del canal). */
  not_listed?: boolean;
  /** Cotizada sin señal a un precio distinto al de la lista: el de lista cuando llegó al CRM. */
  offline_list_price?: number | null;
  /** Entrega estimada de la línea (cotizaciones): para entregas por partes. Vacía: la de la cotización. */
  delivery_date?: string | null;
  product: { id: string; name: string; product_code: string | null; unit: string } | null;
};

/** Las líneas de cotización y de pedido comparten interfaz; cambian las acciones y los textos. */
const KINDS = {
  quote: { add: addQuoteLine, update: updateQuoteLine, remove: removeQuoteLine, title: "Productos cotizados", empty: "Agrega productos desde la lista de precios de la cotización." },
  order: { add: addOrderLine, update: updateOrderLine, remove: removeOrderLine, title: "Productos del pedido", empty: "Agrega productos desde la lista de precios del pedido." },
} as const;
type Kind = keyof typeof KINDS;

/**
 * Una sola plantilla de columnas para títulos, líneas y el formulario de agregar: cada fila es su propia
 * cuadrícula, así que una columna `auto` mediría distinto en cada una y los títulos quedarían corridos.
 * Columnas: producto · cantidad · precio unit. · desc. % · unit. neto · total · acciones (Guardar y quitar).
 */
const COLS = "md:grid-cols-[minmax(0,1fr)_5.5rem_8.5rem_5rem_8.5rem_9rem_7.5rem]";

/** Precio unitario neto: el unitario después del descuento de la línea. */
export const netUnitPrice = (unitPrice: number, discount: number) => Math.round(unitPrice * (100 - Math.min(100, Math.max(0, discount)))) / 100;

function LineRow({ line, canEdit, kind, currency, partial }: { line: QuoteLine; canEdit: boolean; kind: Kind; currency: string; partial: boolean }) {
  const [state, action] = useActionState(KINDS[kind].update.bind(null, line.id), {} as FormState);
  const [delState, del] = useActionState(KINDS[kind].remove.bind(null, line.id), {} as FormState);
  const formId = `ql-${line.id}`;
  const t = useT();
  // «Guardar» se resalta solo cuando la línea tiene cambios sin guardar; vuelve a discreto al guardarse bien.
  const [dirty, setDirty] = useState(false);
  // El unitario neto sigue lo que se escribe en precio y descuento, antes de guardar.
  const [net, setNet] = useState(() => netUnitPrice(Number(line.unit_price), Number(line.discount)));
  const onLineInput = (e: React.FormEvent<HTMLFormElement>) => {
    setDirty(true);
    const data = new FormData(e.currentTarget);
    const price = parseAmount(String(data.get("unit_price") ?? ""));
    const discount = parseAmount(String(data.get("discount") ?? "")) ?? 0;
    if (price !== null) setNet(netUnitPrice(price, discount));
    const quantity = parseAmount(String(data.get("quantity") ?? ""));
    if (price !== null && quantity !== null) setLiveTotal(Math.round(quantity * netUnitPrice(price, discount)));
  };
  // Celular: la línea es una fila compacta y se edita en una hoja desde abajo (`.linea-hoja` en globals.css).
  const sheet = useRef<HTMLDivElement>(null);
  // Navegador sin `popover`: la edición se despliega dentro de la fila.
  const [inline, setInline] = useState(false);
  // Total de la línea con lo que se está escribiendo, antes de guardar (solo se muestra en la hoja).
  const [liveTotal, setLiveTotal] = useState<number | null>(null);
  const openSheet = () => (sheet.current?.showPopover ? sheet.current.showPopover() : setInline((v) => !v));
  // Botones − y +: cambian el campo como si se escribiera, para que el formato y los totales lo sigan.
  const step = (delta: number) => {
    const el = document.getElementById(formId)?.querySelector<HTMLInputElement>('[name="quantity"]');
    if (!el) return;
    const next = Math.max(1, (parseAmount(el.value) ?? 0) + delta);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, String(next));
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  // Cerrar la hoja sin guardar descarta lo escrito: la fila vuelve a abrir con lo guardado.
  const [epoch, setEpoch] = useState(0);
  const onSheetToggle = (e: React.ToggleEvent<HTMLDivElement>) => {
    if (e.newState !== "closed" || !dirty) return;
    setEpoch((n) => n + 1);
    setDirty(false);
    setLiveTotal(null);
    setNet(netUnitPrice(Number(line.unit_price), Number(line.discount)));
  };
  // Al guardar bien, la hoja se cierra.
  useEffect(() => {
    if (!state.message && sheet.current?.matches?.(":popover-open")) sheet.current.hidePopover();
  }, [state]);
  const [seenState, setSeenState] = useState(state);
  if (state !== seenState) {
    setSeenState(state);
    if (!state.message) {
      setDirty(false);
      setLiveTotal(null);
    }
  }
  const summary = (
    <>
      <span className="min-w-0 flex-1 text-left">
        <span className="block font-medium leading-snug">{line.description ?? line.product?.name}</span>
        <span className="num mt-0.5 block text-[0.8125rem] font-normal text-muted">
          {formatNumber(line.quantity)} × {formatCurrency(line.unit_price, currency)}{Number(line.discount) ? ` · −${formatNumber(line.discount)} %` : ""}
        </span>
        {line.delivery_date && <span className="block text-xs font-normal text-muted"><Tr>Entrega</Tr>: <Fmt date={line.delivery_date} /></span>}
        {(line.not_listed || line.offline_list_price != null) && (
          <span className="mt-1 flex flex-wrap gap-1">
            {line.not_listed && <span className="badge badge-warning"><Tr>No codificado</Tr></span>}
            {line.offline_list_price != null && <span className="badge badge-info"><Tr>Cotizado sin señal</Tr></span>}
          </span>
        )}
      </span>
      <span className="num flex-none font-semibold">{formatCurrency(line.line_total, currency)}</span>
    </>
  );
  return (
    <li className={`linea grid gap-2 px-4 py-3 md:items-center ${COLS}`}>
      <div ref={sheet} popover={canEdit ? "auto" : undefined} className={`linea-hoja ${inline ? "linea-en-linea" : ""}`} onToggle={onSheetToggle}>
      <Fragment key={epoch}>
      <div className="min-w-0">
        <p className="truncate font-medium">{line.description ?? line.product?.name}</p>
        <p className="text-xs text-muted">
          {line.product ? <>{line.product.product_code} · {line.product.unit}</>
            : <span className="badge" title={t("Tipología de Carpintería de Obra: no es un producto del catálogo.")}><Tr>A medida</Tr></span>}
          {line.not_listed && <span className="badge badge-warning ml-2" title="No está en la lista de precios del cliente: se cotiza con la lista del canal."><Tr>No codificado</Tr></span>}
          {line.offline_list_price != null && (
            <span className="badge badge-info ml-2" title={`${t("Se cotizó sin conexión con el precio descargado. Precio de lista al llegar al CRM")}: ${formatCurrency(line.offline_list_price, currency)}`}>
              <Tr>Cotizado sin señal</Tr>
            </span>
          )}
        </p>
        {line.offline_list_price != null && (
          <p className="text-xs text-muted"><Tr>Precio de lista al llegar al CRM</Tr>: <span className="num">{formatCurrency(line.offline_list_price, currency)}</span></p>
        )}
        {/* Entregas parciales: cada línea es de una entrega. La fecha se cambia por entrega en el panel de arriba; aquí,
            la de una sola línea. */}
        {kind === "quote" && partial && (canEdit ? (
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted">
            <label htmlFor={`${formId}-entrega`}><Tr>Entrega</Tr></label>
            <input id={`${formId}-entrega`} form={formId} type="date" name="delivery_date" defaultValue={line.delivery_date ?? ""}
              className="input h-7 w-auto px-2 text-xs" onInput={() => setDirty(true)} title={t("Vacía: la entrega estimada de la cotización")} />
          </div>
        ) : line.delivery_date ? (
          <p className="mt-1 text-xs text-muted"><Tr>Entrega</Tr>: <Fmt date={line.delivery_date} /></p>
        ) : null)}
      </div>
      {/* En el celular: cantidad, precio y descuento en una fila con su etiqueta, y el total junto a sus acciones.
          Desde md, «contents» los vuelve celdas de la tabla (los títulos están en la cabecera). */}
      {canEdit ? (
        <form id={formId} action={action} onInput={onLineInput} className="grid grid-cols-3 gap-2 md:contents">
          <div className="linea-cantidad md:contents">
            <label className="block md:contents">
              <span className="label md:hidden"><Tr>Cantidad</Tr></span>
              <AmountInput name="quantity" aria-label="Cantidad" defaultValue={line.quantity} className="input num h-8 text-center" />
            </label>
            <button type="button" className="btn md:hidden" aria-label={t("Una unidad menos")} onClick={() => step(-1)}><Minus size={18} aria-hidden="true" /></button>
            <button type="button" className="btn md:hidden" aria-label={t("Una unidad más")} onClick={() => step(1)}><Plus size={18} aria-hidden="true" /></button>
          </div>
          <label className="block md:contents">
            <span className="label md:hidden"><Tr>Precio unit.</Tr></span>
            <AmountInput name="unit_price" aria-label="Precio unitario" defaultValue={line.unit_price} className="input num h-8 text-right" />
          </label>
          <label className="block md:contents">
            <span className="label md:hidden"><Tr>Desc. %</Tr></span>
            <AmountInput name="discount" aria-label="Descuento %" defaultValue={line.discount} className="input num h-8 text-center" />
          </label>
          <div className="col-span-3 flex flex-wrap items-center justify-between gap-2 md:contents">
            <p className="num text-right" data-testid="unitario-neto">
              <span className="mr-1.5 text-xs text-muted md:hidden"><Tr>Unit. neto</Tr></span>
              {formatCurrency(net, currency)}
            </p>
            <p className="num text-right font-medium">
              <span className="mr-1.5 text-xs font-normal text-muted md:hidden"><Tr>Total</Tr></span>
              <span className="max-md:hidden">{formatCurrency(line.line_total, currency)}</span>
              <span className="md:hidden" data-testid="total-en-hoja">{formatCurrency(liveTotal ?? line.line_total, currency)}</span>
            </p>
            <div className="linea-acciones flex items-center justify-end gap-1">
              <SubmitButton className={`btn btn-sm ${dirty ? "btn-primary" : ""}`} pendingText="…" title={dirty ? t("Esta línea tiene cambios sin guardar") : undefined}><Tr>Guardar</Tr></SubmitButton>
              <ConfirmSubmit formAction={del} className="btn btn-sm btn-ghost text-danger" aria-label="Quitar línea"
                message="¿Quitar esta línea?" confirmLabel="Quitar">
                <Trash2 size={14} /> <span className="md:hidden"><Tr>Quitar</Tr></span>
              </ConfirmSubmit>
            </div>
          </div>
        </form>
      ) : (
        <div className="grid grid-cols-3 gap-2 md:contents">
          <div className="md:contents"><span className="label md:hidden"><Tr>Cantidad</Tr></span><p className="num text-center">{formatNumber(line.quantity)}</p></div>
          <div className="md:contents"><span className="label md:hidden"><Tr>Precio unit.</Tr></span><p className="num text-right">{formatCurrency(line.unit_price, currency)}</p></div>
          <div className="md:contents"><span className="label md:hidden"><Tr>Desc. %</Tr></span><p className="num text-center">{formatNumber(line.discount)}%</p></div>
          <p className="num col-span-3 text-right md:col-span-1" data-testid="unitario-neto">
            <span className="mr-1.5 text-xs text-muted md:hidden"><Tr>Unit. neto</Tr></span>
            {formatCurrency(net, currency)}
          </p>
          <p className="num col-span-3 text-right font-medium md:col-span-1">
            <span className="mr-1.5 text-xs font-normal text-muted md:hidden"><Tr>Total</Tr></span>
            {formatCurrency(line.line_total, currency)}
          </p>
          <span className="hidden md:block" />
        </div>
      )}
      </Fragment>
      {/* En el celular el error sale dentro de la hoja, que es lo que está a la vista. */}
      {(state.message || delState.message) && <p className="error-text mt-2 md:hidden" role="alert">{state.message ?? delState.message}</p>}
      </div>
      {/* Fila compacta del celular: va después de la hoja para que en computador el primer texto sea el de la fila real. */}
      {canEdit ? (
        <button type="button" className="linea-fila md:hidden" aria-haspopup="dialog" onClick={openSheet}>
          {summary}<ChevronRight size={18} className="flex-none text-muted" aria-hidden="true" />
        </button>
      ) : <div className="linea-fila md:hidden">{summary}</div>}
      {(state.message || delState.message) && <p className="error-text max-md:hidden md:col-span-7">{state.message ?? delState.message}</p>}
    </li>
  );
}

export function QuoteLines({ quoteId, lines, canEdit, kind = "quote", currency = "COP", allowFree = false }: {
  quoteId: string; lines: QuoteLine[]; canEdit: boolean; kind?: Kind; currency?: string;
  /** Carpintería de Obra: además de productos del catálogo, admite tipologías escritas a mano con su valor. */
  allowFree?: boolean;
}) {
  const [state, action] = useActionState(KINDS[kind].add.bind(null, quoteId), {} as FormState);
  const formRef = useRef<HTMLFormElement>(null);
  const t = useT();
  // Entregas parciales: alguna línea tiene su propia fecha de entrega.
  const partial = kind === "quote" && lines.some((l) => l.delivery_date);
  const [free, setFree] = useState(allowFree);
  // Celular: el formulario de agregar se abre con un botón, para que la lista de líneas quede a la vista.
  const [adding, setAdding] = useState(false);
  const custom = allowFree && free;
  useEffect(() => {
    if (state.ok) formRef.current?.reset();
  }, [state]);

  return (
    <section className="card overflow-hidden">
      <div className="card-header">
        <h2 className="card-title"><Tr>{KINDS[kind].title}</Tr> <span className="badge">{lines.length}</span></h2>
        {/* Cotización: el catálogo con filtros, para elegir varios productos sin saber la referencia exacta. */}
        {canEdit && kind === "quote" && <CatalogPicker quoteId={quoteId} className="btn-sm max-md:hidden" />}
      </div>
      <div className={`hidden ${COLS} gap-2 border-b border-line bg-surface-2 px-4 py-2 text-[0.7rem] font-medium uppercase tracking-[0.12em] text-muted md:grid`}>
        <span><Tr>{allowFree ? "Producto o tipología" : "Producto"}</Tr></span><span className="text-center"><Tr>Cantidad</Tr></span><span className="text-right"><Tr>Precio unit.</Tr></span>
        <span className="text-center"><Tr>Desc. %</Tr></span><span className="text-right" title={t("Precio unitario después del descuento")}><Tr>Unit. neto</Tr></span><span className="text-right"><Tr>Total</Tr></span><span />
      </div>
      <ul className="divide-y divide-[var(--border)]">
        {lines.length === 0 && (
          <li className="px-4 py-8 text-center text-sm text-muted">
            <Tr>{allowFree ? "Agrega las tipologías que cotizó diseño, con su valor y descuento, o productos del catálogo." : KINDS[kind].empty}</Tr>
          </li>
        )}
        {/* La clave lleva la fecha: al mover una entrega desde el panel, el campo de la línea toma la fecha nueva. */}
        {lines.map((line) => <LineRow key={`${line.id}-${line.delivery_date ?? ""}`} line={line} canEdit={canEdit} kind={kind} currency={currency} partial={partial} />)}
      </ul>
      {canEdit && !adding && (
        <div className="grid gap-2 border-t border-line p-3 md:hidden">
          {kind === "quote" && <CatalogPicker quoteId={quoteId} className="btn-primary w-full justify-center" />}
          <button type="button" className={`btn w-full justify-center ${kind === "quote" ? "" : "btn-primary"}`} onClick={() => setAdding(true)}>
            <Plus size={15} /> <Tr>{allowFree ? "Agregar producto o tipología" : "Agregar producto"}</Tr>
          </button>
        </div>
      )}
      {canEdit && (
        <form ref={formRef} action={action} className={`grid grid-cols-3 gap-2 border-t border-line bg-surface-2 px-4 py-4 md:items-end ${adding ? "" : "max-md:hidden"} ${COLS}`}>
          {allowFree && (
            <div className="col-span-3 flex flex-wrap gap-1 md:col-span-7" role="group" aria-label={t("Qué se agrega")}>
              <button type="button" className={`btn btn-sm ${custom ? "btn-primary" : ""}`} aria-pressed={custom} onClick={() => setFree(true)}><Tr>Tipología a medida</Tr></button>
              <button type="button" className={`btn btn-sm ${custom ? "" : "btn-primary"}`} aria-pressed={!custom} onClick={() => setFree(false)}><Tr>Producto del catálogo</Tr></button>
            </div>
          )}
          {custom ? (
            <div className="col-span-3 md:col-span-1">
              <input type="hidden" name="_free" value="1" />
              <label className="label" htmlFor="ql-typology"><Tr>Tipología</Tr></label>
              <input key={state.values?.nonce ?? "add"} id="ql-typology" name="description" type="text" className="input" maxLength={200}
                placeholder={t("P. ej. Cocina en L · Apto tipo B")} aria-invalid={Boolean(state.errors?.description)} />
            </div>
          ) : (
            <div className="col-span-3 md:col-span-1">
              <label className="label" htmlFor="ql-product"><Tr>Producto</Tr></label>
              <LookupInput key={state.values?.nonce ?? "add"} id="ql-product" name="product_id" object="products" placeholder="Buscar producto o referencia…"
                invalid={Boolean(state.errors?.product_id)} />
            </div>
          )}
          {/* Cantidad, precio y descuento son cifras cortas: título y dato centrados. */}
          <div className="text-center">
            <label className="label" htmlFor="ql-qty"><Tr>Cantidad</Tr></label>
            <AmountInput id="ql-qty" name="quantity" defaultValue={1} className="input num text-center" />
          </div>
          <div className="text-center">
            <label className="label" htmlFor="ql-price"><Tr>{custom ? "Valor unitario" : "Precio (opcional)"}</Tr></label>
            <AmountInput key={custom ? "valor" : "precio"} id="ql-price" name="unit_price" className="input num text-center" placeholder={custom ? "" : "De la lista"}
              aria-invalid={Boolean(state.errors?.unit_price)} />
          </div>
          <div className="text-center">
            <label className="label" htmlFor="ql-disc"><Tr>Desc. %</Tr></label>
            <AmountInput id="ql-disc" name="discount" defaultValue={0} className="input num text-center" />
          </div>
          {/* Ocupa las columnas de unitario neto, total y acciones, para que los campos queden bajo sus títulos. */}
          <div className="col-span-3 flex md:col-span-3 md:justify-end">
            <SubmitButton className="btn btn-primary w-full md:w-auto" pendingText="Agregando…"><Plus size={15} /> <Tr>Agregar</Tr></SubmitButton>
          </div>
          {!state.ok && (state.message || state.errors) && (
            <p className="error-text col-span-3 md:col-span-7">{state.message ?? Object.values(state.errors ?? {})[0]}</p>
          )}
        </form>
      )}
    </section>
  );
}
