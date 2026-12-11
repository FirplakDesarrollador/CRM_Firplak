import { AlertTriangle, Database } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { Fmt } from "@/components/ui/Fmt";
import { Tr } from "@/components/ui/Tr";
import { formatCurrency, formatNumber } from "@/lib/format";
import { getT } from "@/lib/i18n/server";
import { sapCompany } from "@/lib/sap/client";
import { accountTotals, docAmounts, formatUsd, invoiceStatus, type AccountCurrency } from "@/lib/sap/account-money";
import { getCustomerSummary, getItem, SapPending } from "@/lib/sap/data";
import type { SapDocument } from "@/lib/sap/types";
import { SapDocLines } from "./SapDocLines";
import { SapOrderLines } from "./SapOrderLines";

const Kpi = ({ label, value, tone }: { label: string; value: string; tone?: string }) => (
  <div className="rounded-[10px] border border-line p-3">
    <p className="text-xs text-muted">{label}</p>
    <p className={`num mt-0.5 text-lg font-medium ${tone ?? ""}`}>{value}</p>
  </div>
);

function Header({ title, subtitle, syncedAt }: { title: string; subtitle: string; syncedAt?: string }) {
  return (
    <div className="card-header flex-wrap gap-1">
      <h2 className="card-title"><Database size={16} /> {title}</h2>
      <span className="text-xs text-muted">{subtitle}{syncedAt && <> · <Tr>Actualizado</Tr> <Fmt datetime={syncedAt} /></>}</span>
    </div>
  );
}

/** Total sin IVA y con IVA de un documento: al cliente se le habla con IVA; el asesor cuenta su venta sin IVA. */
const Totals = ({ doc, currency }: { doc: SapDocument; currency: AccountCurrency }) => {
  // Un cliente en dólares puede tener algún documento en pesos: ese se muestra en pesos, con su moneda escrita.
  const own = docAmounts(doc, currency);
  const a = own ?? docAmounts(doc, "COP")!;
  const money = own && currency === "USD" ? formatUsd : (v: number) => `${formatCurrency(v)}${own ? "" : " COP"}`;
  return (
    <>
      <td className="num whitespace-nowrap text-right">{a.vat === undefined ? "—" : money(a.total - a.vat)}</td>
      <td className="num whitespace-nowrap text-right">{money(a.total)}</td>
    </>
  );
};

const Pending = () => (
  <section className="card p-4 text-sm text-muted"><Tr>Todavía no se ha traído de SAP. Llegará con la próxima sincronización (lunes a viernes, cada dos horas).</Tr></section>
);

/** Cliente en SAP Business One: cartera, cupo, pedidos abiertos y facturas (solo lectura). */
export async function SapAccountCard({ cardCode }: { cardCode: string | null }) {
  const t = await getT();
  if (!cardCode) {
    return <section className="card p-4 text-sm text-muted"><Tr>Esta cuenta no tiene Código SAP. Agrégalo con «Editar» para ver su información de SAP.</Tr></section>;
  }
  let data: Awaited<ReturnType<typeof getCustomerSummary>>;
  try {
    data = await getCustomerSummary(cardCode);
  } catch (e) {
    if (e instanceof SapPending) return <Pending />;
    return <section className="card p-4"><Alert tone="error">{t("No se pudo consultar SAP:")} {(e as Error).message}</Alert></section>;
  }
  if (!data) return <section className="card p-4 text-sm text-muted">{t("No existe un socio de negocio con el código")} <code>{cardCode}</code> {t("en SAP.")}</section>;
  const { partner: p, orders, deliveries, invoices } = data;
  const totals = accountTotals(data);
  const { currency, available, overdue } = totals;
  const money = currency === "USD" ? formatUsd : (v: number) => formatCurrency(v);

  return (
    <section className="card overflow-hidden">
      <Header title={`${t("SAP Business One")} · ${p.CardCode}`} subtitle={[p.CardName, t("Solo lectura"), sapCompany()].filter(Boolean).join(" · ")} syncedAt={data.syncedAt} />
      <div className="grid gap-2 p-4 sm:grid-cols-2 2xl:grid-cols-5">
        <Kpi label={t("Saldo de cartera")} value={money(totals.balance)} />
        <Kpi label={t("Cartera vencida")} value={money(overdue)} tone={overdue > 0 ? "text-danger" : undefined} />
        <Kpi label={t("Cupo de crédito")} value={money(totals.limit)} />
        <Kpi label={t("Cupo disponible")} value={money(available)} tone={available < 0 ? "text-danger" : "text-success"} />
        <Kpi label={t("Pedidos y entregas abiertos")} value={money(totals.open)} />
      </div>
      {currency === "USD" && (
        <p className="mx-4 mb-3 text-xs text-muted" data-testid="sap-en-dolares">
          <Tr>Cliente en dólares en SAP: todo se muestra en USD. El saldo de cartera es lo pendiente de sus facturas abiertas; los pedidos y entregas abiertos, su saldo por entregar o facturar.</Tr>
          {totals.skipped > 0 && <> <Tr>Hay documentos abiertos en pesos que no entran en estas cifras:</Tr> {totals.skipped}.</>}
        </p>
      )}
      {available < 0 && (
        <p className="mx-4 mb-3 flex items-center gap-2 text-sm text-danger"><AlertTriangle size={15} /> <Tr>El cliente superó su cupo de crédito: revisa con cartera antes de comprometer nuevos pedidos.</Tr></p>
      )}
      <div className="grid gap-4 border-t border-line p-4">
        <div className="overflow-x-auto">
          <h3 className="mb-2 text-sm font-semibold"><Tr>Pedidos de venta abiertos</Tr> <span className="badge">{orders.length}</span></h3>
          {orders.length === 0 ? <p className="text-sm text-muted"><Tr>Sin pedidos abiertos.</Tr></p> : (
            <table className="table">
              <thead><tr><th>N.º</th><th><Tr>Fecha</Tr></th><th><Tr>Próximo despacho</Tr></th><th><Tr>OC cliente</Tr></th><th><Tr>Tipo de pedido</Tr></th><th><Tr>Persona de contacto</Tr></th><th className="text-right"><Tr>Total sin IVA</Tr></th><th className="text-right"><Tr>Total con IVA</Tr></th></tr></thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.DocEntry}>
                    <td className="num"><SapOrderLines docNum={o.DocNum} lines={o.Lines ?? []} /></td>
                    <td className="whitespace-nowrap"><Fmt date={o.DocDate.slice(0, 10)} /></td>
                    <td className="whitespace-nowrap"><Fmt date={(o.NextShipDate ?? o.DocDueDate).slice(0, 10)} /></td>
                    <td>{o.NumAtCard ?? "—"}</td>
                    <DocContext doc={o} />
                    <Totals doc={o} currency={currency} />
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="overflow-x-auto">
          <h3 className="mb-2 text-sm font-semibold"><Tr>Entregas sin facturar</Tr> <span className="badge">{deliveries.length}</span></h3>
          {deliveries.length === 0 ? <p className="text-sm text-muted"><Tr>Sin entregas pendientes de facturar.</Tr></p> : (
            <table className="table">
              <thead><tr><th>N.º</th><th><Tr>Fecha</Tr></th><th><Tr>OC cliente</Tr></th><th><Tr>Tipo de pedido</Tr></th><th><Tr>Persona de contacto</Tr></th><th className="text-right"><Tr>Total sin IVA</Tr></th><th className="text-right"><Tr>Total con IVA</Tr></th></tr></thead>
              <tbody>
                {deliveries.map((d) => (
                  <tr key={d.DocEntry}>
                    <td className="num"><SapDocLines kind="delivery" docNum={d.DocNum} lines={d.Items ?? []} usd={currency === "USD" && d.DocCurrency === "USD"} /></td>
                    <td className="whitespace-nowrap"><Fmt date={d.DocDate.slice(0, 10)} /></td>
                    <td>{d.NumAtCard ?? "—"}</td>
                    <DocContext doc={d} />
                    <Totals doc={d} currency={currency} />
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="overflow-x-auto">
          <h3 className="mb-2 text-sm font-semibold"><Tr>Facturas abiertas y recientes</Tr> <span className="badge">{invoices.length}</span></h3>
          {invoices.length === 0 ? <p className="text-sm text-muted"><Tr>Sin facturas.</Tr></p> : (
            <table className="table">
              <thead><tr><th>N.º</th><th><Tr>Fecha</Tr></th><th><Tr>Vence</Tr></th><th><Tr>Tipo de pedido</Tr></th><th><Tr>Persona de contacto</Tr></th><th className="text-right"><Tr>Total sin IVA</Tr></th><th className="text-right"><Tr>Total con IVA</Tr></th><th className="text-right"><Tr>Pendiente</Tr></th><th><Tr>Estado</Tr></th></tr></thead>
              <tbody>
                {invoices.map((i) => {
                  const s = invoiceStatus(i, undefined, currency);
                  const own = docAmounts(i, currency) !== null;
                  return (
                    <tr key={i.DocEntry}>
                      <td className="num"><SapDocLines kind="invoice" docNum={i.DocNum} lines={i.Items ?? []} usd={currency === "USD" && i.DocCurrency === "USD"} /></td>
                      <td className="whitespace-nowrap"><Fmt date={i.DocDate.slice(0, 10)} /></td>
                      <td className="whitespace-nowrap"><Fmt date={i.DocDueDate.slice(0, 10)} /></td>
                      <DocContext doc={i} />
                      <Totals doc={i} currency={currency} />
                      <td className="num whitespace-nowrap text-right">{own ? money(s.pending) : `${formatCurrency(s.pending)} COP`}</td>
                      <td><span className={`badge ${s.overdue ? "badge-danger" : s.open ? "badge-warning" : "badge-success"}`}>{t(s.overdue ? "Vencida" : s.open ? "Pendiente" : "Pagada")}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </section>
  );
}

/** Artículo en SAP: inventario por bodega y listas de precios (solo lectura). */
/** Bodega de disponible real (la que se reserva en SAP). La base usa la misma: `public.sap_stock_warehouse()`. */
const STOCK_WAREHOUSE = "PT-01";

export async function SapProductCard({ itemCode }: { itemCode: string | null }) {
  const t = await getT();
  if (!itemCode) return <section className="card p-4 text-sm text-muted"><Tr>Este producto no tiene referencia: debe coincidir con el código del artículo en SAP (ItemCode).</Tr></section>;
  let item: Awaited<ReturnType<typeof getItem>>;
  try {
    item = await getItem(itemCode);
  } catch (e) {
    if (e instanceof SapPending) return <Pending />;
    return <section className="card p-4"><Alert tone="error">{t("No se pudo consultar SAP:")} {(e as Error).message}</Alert></section>;
  }
  if (!item) return <section className="card p-4 text-sm text-muted">{t("No existe un artículo con el código")} <code>{itemCode}</code> {t("en SAP.")}</section>;
  // Las cifras principales son las de la bodega de disponible real (PT-01), la que se reserva en SAP: es en lo que se
  // fija el vendedor. El total de todas las bodegas queda en una línea aparte y el detalle, en la tabla.
  const warehouses = item.ItemWarehouseInfoCollection ?? [];
  const main = warehouses.find((w) => w.WarehouseCode === STOCK_WAREHOUSE);
  const inStock = Number(main?.InStock ?? 0);
  const committed = Number(main?.Committed ?? 0);
  const available = inStock - committed;
  const others = warehouses.some((w) => w.WarehouseCode !== STOCK_WAREHOUSE && (w.InStock || w.Committed));

  return (
    <section className="card overflow-hidden">
      <Header title={`${t("SAP Business One")} · ${item.ItemCode}`} subtitle={`${item.ItemName} · ${t("Solo lectura")}`} syncedAt={item.syncedAt} />
      <div className="grid gap-2 p-4 sm:grid-cols-3">
        <Kpi label={`${t("En inventario")} · ${STOCK_WAREHOUSE}`} value={formatNumber(inStock)} />
        <Kpi label={`${t("Comprometido con clientes")} · ${STOCK_WAREHOUSE}`} value={formatNumber(committed)} />
        <Kpi label={`${t("Disponible real")} · ${STOCK_WAREHOUSE}`} value={formatNumber(available)} tone={available <= 0 ? "text-danger" : "text-success"} />
      </div>
      <p className="px-4 pb-3 text-xs text-muted" data-testid="sap-otras-bodegas">
        {t("Disponible real = En inventario − Comprometido en {bodega}, la bodega que se reserva.").replace("{bodega}", STOCK_WAREHOUSE)}
        {others && <> {t("Sumando todas las bodegas:")} {formatNumber(item.QuantityOnStock)} {t("en inventario y")} {formatNumber(item.QuantityOrderedByCustomers ?? 0)} {t("comprometidas (detalle abajo).")}</>}
      </p>
      <div className="grid gap-4 border-t border-line p-4 xl:grid-cols-2">
        <div>
          <h3 className="mb-2 text-sm font-semibold"><Tr>Inventario por bodega</Tr></h3>
          <table className="table">
            <thead><tr><th><Tr>Bodega</Tr></th><th className="text-right"><Tr>En inventario</Tr></th><th className="text-right"><Tr>Comprometido</Tr></th><th className="text-right"><Tr>Pedido a proveedor</Tr></th></tr></thead>
            <tbody>
              {(item.ItemWarehouseInfoCollection ?? []).filter((w) => w.InStock || w.Committed || w.Ordered).map((w) => (
                <tr key={w.WarehouseCode} className={w.WarehouseCode === STOCK_WAREHOUSE ? "font-medium" : undefined}>
                  <td>{w.WarehouseCode}{w.WarehouseCode === STOCK_WAREHOUSE && <span className="badge badge-brand ml-2"><Tr>Disponible real</Tr></span>}</td>
                  <td className="num text-right">{formatNumber(w.InStock)}</td>
                  <td className="num text-right">{formatNumber(w.Committed)}</td>
                  <td className="num text-right">{formatNumber(w.Ordered)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <h3 className="mb-2 text-sm font-semibold"><Tr>Listas de precios en SAP</Tr></h3>
          <table className="table">
            <thead><tr><th><Tr>Lista</Tr></th><th className="text-right"><Tr>Precio</Tr></th></tr></thead>
            <tbody>
              {(item.ItemPrices ?? []).filter((p) => p.Price > 0).map((p) => (
                <tr key={p.PriceList}>
                  <td>{p.PriceListName ?? `${t("Lista")} ${p.PriceList}`}</td>
                  <td className="num text-right">{formatCurrency(p.Price)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

/** Tipo de pedido y persona de contacto de un documento: en constructores, el contacto dice de qué proyecto es. */
function DocContext({ doc }: { doc: SapDocument }) {
  return (
    <>
      <td className="whitespace-nowrap" data-testid="doc-tipo">{doc.OrderType || "—"}</td>
      <td className="min-w-40 max-w-64" data-testid="doc-contacto">{doc.ContactPerson || "—"}</td>
    </>
  );
}
