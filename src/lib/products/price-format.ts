// Cómo se muestra un precio de lista. Las listas B2B (Constructores, Distribución, exportación) se hablan antes de
// IVA; la de B2C, con el IVA incluido, que es como se le habla al consumidor final (decisión de Luis, 18 dic 2026).
// La cotización y el pedido siguen calculando igual: precio antes de IVA más el impuesto.

export type PriceBookInfo = { id: string; name: string; currency: string; market: string; withTax: boolean };

/** IVA general con el que se muestran los precios de B2C (el mismo valor por defecto de cotizaciones y pedidos). */
export const TAX_RATE = 19;

/** El precio como se muestra en esa lista: con IVA en B2C, como está en las demás. */
export function shownPrice(unitPrice: number, book: Pick<PriceBookInfo, "withTax">) {
  return book.withTax ? unitPrice * (1 + TAX_RATE / 100) : unitPrice;
}

const cop = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const usd = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** «$461,282» en pesos (sin decimales); «$27.90 USD» en dólares (con centavos). */
export function formatPrice(value: number, currency: string) {
  return currency === "COP" ? `$${cop.format(Math.round(value))}` : `$${usd.format(value)} ${currency}`;
}

/** «antes de IVA» o «IVA incluido», según la lista. */
export function taxNote(book: Pick<PriceBookInfo, "withTax">) {
  return book.withTax ? "IVA incluido" : "antes de IVA";
}
