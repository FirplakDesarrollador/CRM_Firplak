import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { PriceBookInfo } from "./price-format";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type SP = Record<string, string | string[] | undefined>;

export type PriceContext = {
  /** Listas de canal que el usuario puede leer (la base ya las limita a sus canales). */
  books: PriceBookInfo[];
  /** La lista con la que se muestran precios; null = todavía no se eligió. */
  book: PriceBookInfo | null;
  /** El cliente para el que se está armando la selección, si se eligió por cliente. */
  account: { id: string; name: string } | null;
  /** Solo productos con precio en la lista elegida. */
  onlyPriced: boolean;
};

const info = (b: { id: string; name: string; currency: string; channel: string | null; market: string }): PriceBookInfo =>
  ({ id: b.id, name: b.name, currency: b.currency, market: b.market, withTax: b.channel === "Canal B2C" });

/**
 * Con qué lista se muestran los precios en Productos: la del cliente elegido (`?cliente=`: la propia o la de su canal,
 * la misma que usará la cotización), la lista elegida (`?lista=`) o, si el usuario solo tiene una, esa.
 */
export async function getPriceContext(sp: SP): Promise<PriceContext> {
  const supabase = await createClient();
  const { data } = await supabase.from("price_books").select("id, name, currency, channel, market")
    .eq("is_active", true).eq("is_client_list", false).order("market", { ascending: false }).order("name");
  const books = (data ?? []).map(info);
  const onlyPriced = sp.conprecio === "1";
  const cliente = typeof sp.cliente === "string" && UUID.test(sp.cliente) ? sp.cliente : null;
  const lista = typeof sp.lista === "string" && UUID.test(sp.lista) ? sp.lista : null;

  if (cliente) {
    const { data: account } = await supabase.from("accounts").select("id, name, market").eq("id", cliente).maybeSingle();
    if (account) {
      const currency = account.market === "Internacional" ? "USD" : "COP";
      const { data: bookId } = await supabase.rpc("default_price_book", { p_account: account.id, p_currency: currency });
      let book = books.find((b) => b.id === bookId) ?? null;
      if (!book && bookId) {
        const { data: own } = await supabase.from("price_books").select("id, name, currency, channel, market").eq("id", bookId as string).maybeSingle();
        book = own ? info(own) : null;
      }
      return { books, book, account: { id: account.id, name: account.name }, onlyPriced: onlyPriced && Boolean(book) };
    }
  }
  const book = books.find((b) => b.id === lista) ?? (books.length === 1 ? books[0] : null);
  return { books, book, account: null, onlyPriced: onlyPriced && Boolean(book) };
}

/** Precio de cada producto en una lista (los que no tienen, no aparecen). */
export async function getPrices(bookId: string, productIds: string[]): Promise<Record<string, number>> {
  if (!productIds.length) return {};
  const supabase = await createClient();
  const { data } = await supabase.from("price_book_entries").select("product_id, unit_price")
    .eq("price_book_id", bookId).eq("is_active", true).in("product_id", productIds);
  return Object.fromEntries((data ?? []).map((e) => [e.product_id, Number(e.unit_price)]));
}
