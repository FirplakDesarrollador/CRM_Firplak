// Tipos de la información de SAP que muestra el CRM (los usan el servidor y los componentes de cliente).
export type SapPartner = {
  CardCode: string; CardName: string; FederalTaxID?: string | null; Phone1?: string | null; EmailAddress?: string | null;
  CurrentAccountBalance: number; OpenOrdersBalance: number; OpenDeliveryNotesBalance: number; CreditLimit: number;
  /** Moneda del socio en SAP («USD» en los clientes del exterior). Los saldos van en pesos; el cupo, en esta moneda. */
  Currency?: string | null;
};
/** Línea de un pedido de venta: cantidades y fecha plan de despacho (cada línea puede tener la suya). */
export type SapOrderLine = {
  Line: number; ItemCode: string; ItemDescription: string; Quantity: number; Invoiced: number;
  /** Lo que producción ya entregó a despacho y no se ha facturado. Nulo: no se calcula (artículos de compra). */
  InDispatch: number | null;
  ShipDate: string | null; ClientDate: string | null; Open: boolean; LineTotal: number;
};
/** Línea de una entrega o de una factura: cantidad del documento, valor unitario y total de la línea, sin IVA. */
export type SapDocLine = { Line: number; ItemCode: string; ItemDescription: string; Quantity: number; UnitPrice: number; LineTotal: number;
  /** Solo documentos en moneda extranjera: unitario y total de la línea en la moneda del documento. */
  UnitPriceFc?: number; LineTotalFc?: number };
export type SapDocument = {
  DocEntry: number; DocNum: number; DocDate: string; DocDueDate: string; DocTotal: number; VatSum?: number; PaidToDate?: number;
  /** Solo documentos en moneda extranjera: total, IVA y pagado en la moneda del documento, y su saldo abierto (pedidos y entregas). */
  DocTotalFc?: number; VatSumFc?: number; PaidToDateFC?: number; OpenFc?: number;
  DocCurrency?: string; DocumentStatus: string; Cancelled?: string; NumAtCard?: string | null;
  /** Traídos por el agente: tipo de pedido (normal, muestra, reposición…) y persona de contacto del documento (en constructores, el proyecto). */
  OrderType?: string | null; ContactPerson?: string | null;
  /** Solo pedidos traídos por el agente: próxima fecha de despacho pendiente y líneas. */
  NextShipDate?: string | null; Lines?: SapOrderLine[];
  /** Solo entregas y facturas traídas por el agente (las más recientes de cada lista): sus líneas. */
  Items?: SapDocLine[];
};
export type SapItem = {
  ItemCode: string; ItemName: string; QuantityOnStock: number; QuantityOrderedByCustomers?: number; QuantityOrderedFromVendors?: number;
  SalesUnit?: string | null;
  ItemPrices?: { PriceList: number; PriceListName?: string; Price: number; Currency?: string | null }[];
  ItemWarehouseInfoCollection?: { WarehouseCode: string; InStock: number; Committed: number; Ordered: number }[];
};
export type SapCustomerSummary = { partner: SapPartner; orders: SapDocument[]; deliveries: SapDocument[]; invoices: SapDocument[]; syncedAt?: string };
