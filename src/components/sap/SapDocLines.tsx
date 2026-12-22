"use client";

import { useRef } from "react";
import { X } from "lucide-react";
import { Tr } from "@/components/ui/Tr";
import { formatCurrency, formatNumber } from "@/lib/format";
import { formatUsd } from "@/lib/sap/account-money";
import type { SapDocLine } from "@/lib/sap/types";

/**
 * Número de una entrega o de una factura que abre una ventana con sus líneas: artículo, cantidad del documento, valor
 * unitario y valor total de cada línea. Más sencilla que la del pedido: aquí no hay despachos pendientes.
 */
export function SapDocLines({ kind, docNum, lines, usd = false }: { kind: "delivery" | "invoice"; docNum: number; lines: SapDocLine[]; usd?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  if (!lines.length) return <>{docNum}</>;
  // Documento en dólares de un cliente en dólares: las líneas van en la moneda del documento (si la copia las trae).
  const inUsd = usd && lines.every((l) => typeof l.LineTotalFc === "number");
  const money = inUsd ? formatUsd : (v: number) => formatCurrency(v);
  const unit = (l: SapDocLine) => (inUsd ? l.UnitPriceFc! : l.UnitPrice);
  const lineTotal = (l: SapDocLine) => (inUsd ? l.LineTotalFc! : l.LineTotal);
  const total = lines.reduce((n, l) => n + lineTotal(l), 0);
  return (
    <>
      <button type="button" className="link num" onClick={() => ref.current?.showModal()} aria-haspopup="dialog">{docNum}</button>
      <dialog ref={ref} onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }}
        className="ventana-sap m-auto w-[min(60rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-0 text-ink shadow-[var(--shadow-lg)]">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-3">
          <h2 className="text-lg font-medium"><Tr>{kind === "delivery" ? "Entrega" : "Factura"}</Tr> <span className="num">{docNum}</span> · <Tr>líneas</Tr></h2>
          <button type="button" className="btn btn-sm" onClick={() => ref.current?.close()} aria-label="Cerrar"><X size={15} /></button>
        </div>
        <div className="ventana-sap-cuerpo p-5">
          <div className="ventana-sap-tabla">
          <table className="table">
            <thead>
              <tr>
                <th><Tr>Artículo</Tr></th>
                <th className="text-right"><Tr>Cantidad</Tr></th>
                <th className="text-right"><Tr>Valor unitario</Tr></th>
                <th className="text-right"><Tr>Valor total</Tr></th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.Line}>
                  <td>
                    <span className="block">{l.ItemDescription}</span>
                    <span className="num block text-xs text-muted">{l.ItemCode}</span>
                  </td>
                  <td className="num text-right">{formatNumber(l.Quantity)}</td>
                  <td className="num whitespace-nowrap text-right">{money(unit(l))}</td>
                  <td className="num whitespace-nowrap text-right">{money(lineTotal(l))}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-medium">
                <td colSpan={3} className="text-right"><Tr>Total de las líneas</Tr></td>
                <td className="num text-right" data-testid="total-lineas">{money(total)}</td>
              </tr>
            </tfoot>
          </table>
          </div>
          <p className="mt-3 text-xs text-muted"><Tr>Valores sin IVA, con el descuento de cada línea. Si el documento tiene un descuento general, su total puede ser menor que esta suma.</Tr>{usd && !inUsd && <> <Tr>Líneas en pesos: la copia de SAP aún no trae su valor en dólares.</Tr></>}</p>
        </div>
      </dialog>
    </>
  );
}
