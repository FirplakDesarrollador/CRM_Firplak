import type { SapCustomerSummary, SapDocument } from "./types";

/**
 * Moneda en la que se lee la información de SAP de una cuenta. Un cliente que SAP maneja en dólares (su socio de negocio
 * tiene moneda USD) se muestra en dólares: los documentos traen su valor en la moneda del documento, y el cupo de
 * crédito ya está escrito en dólares en SAP. Los saldos del socio solo existen en pesos, así que la cartera y lo
 * abierto se suman desde los documentos.
 */
export type AccountCurrency = "COP" | "USD";

export const accountCurrency = (summary: Pick<SapCustomerSummary, "partner">): AccountCurrency => (summary.partner.Currency === "USD" ? "USD" : "COP");

/** ¿El documento trae su valor en dólares? (Un cliente en dólares puede tener algún documento en pesos.) */
const inUsd = (d: SapDocument) => d.DocCurrency === "USD" && typeof d.DocTotalFc === "number";

/** Total con IVA, IVA y lo pagado de un documento, en la moneda de la cuenta. Nulo: el documento no está en esa moneda. */
export function docAmounts(d: SapDocument, currency: AccountCurrency): { total: number; vat: number | undefined; paid: number; open: number } | null {
  if (currency === "COP") return { total: d.DocTotal, vat: d.VatSum, paid: d.PaidToDate ?? 0, open: d.DocTotal };
  if (!inUsd(d)) return null;
  return { total: d.DocTotalFc!, vat: d.VatSumFc ?? 0, paid: d.PaidToDateFC ?? 0, open: d.OpenFc ?? d.DocTotalFc! };
}

/** Saldo pendiente y si está vencida una factura abierta, en la moneda de la cuenta. */
export function invoiceStatus(inv: SapDocument, today = new Date().toISOString().slice(0, 10), currency: AccountCurrency = "COP") {
  const a = docAmounts(inv, currency) ?? docAmounts(inv, "COP")!;
  const pending = Math.max(0, a.total - a.paid);
  const open = inv.DocumentStatus === "bost_Open" && pending > 0;
  return { pending, open, overdue: open && inv.DocDueDate.slice(0, 10) < today };
}

/** Las cinco cifras de la cabecera: cartera, vencido, cupo, disponible y pedidos y entregas abiertos. */
export function accountTotals(summary: SapCustomerSummary, today = new Date().toISOString().slice(0, 10)) {
  const currency = accountCurrency(summary);
  const p = summary.partner;
  if (currency === "COP") {
    const overdue = summary.invoices.map((i) => invoiceStatus(i, today)).filter((s) => s.overdue).reduce((n, s) => n + s.pending, 0);
    const open = p.OpenOrdersBalance + p.OpenDeliveryNotesBalance;
    return { currency, balance: p.CurrentAccountBalance, overdue, limit: p.CreditLimit, open, available: p.CreditLimit - p.CurrentAccountBalance - open, skipped: 0 };
  }
  // En dólares: la cartera es lo pendiente de las facturas abiertas; lo abierto, el saldo abierto de pedidos y entregas.
  const usd = (docs: SapDocument[]) => docs.filter(inUsd);
  const states = usd(summary.invoices).map((i) => invoiceStatus(i, today, "USD")).filter((s) => s.open);
  const balance = states.reduce((n, s) => n + s.pending, 0);
  const overdue = states.filter((s) => s.overdue).reduce((n, s) => n + s.pending, 0);
  const open = [...usd(summary.orders), ...usd(summary.deliveries)].reduce((n, d) => n + docAmounts(d, "USD")!.open, 0);
  const skipped = [...summary.orders, ...summary.deliveries, ...summary.invoices].filter((d) => !inUsd(d) && d.DocumentStatus === "bost_Open").length;
  return { currency, balance, overdue, limit: p.CreditLimit, open, available: p.CreditLimit - balance - open, skipped };
}

const usdFmt = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Dólares con centavos: «USD 71,175.93». Los valores de SAP en dólares traen centavos y los precios unitarios son pequeños. */
export function formatUsd(value: number | null | undefined) {
  if (value === null || value === undefined) return "—";
  return `${value < 0 ? "−" : ""}USD ${usdFmt.format(Math.abs(value))}`;
}
