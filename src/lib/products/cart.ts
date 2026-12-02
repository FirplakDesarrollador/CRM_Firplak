import "server-only";
import { createClient } from "@/lib/supabase/server";

const MAX = 100;

/**
 * Agrega a una cotización recién creada los productos de la selección («carrito»), cada uno con el precio que le
 * toca en la lista de esa cotización (la del cliente o la de su canal). Los que no tienen precio no se agregan y se
 * devuelven para avisarlo.
 */
function parseCart(raw: string): { id: string; qty: number }[] | null {
  let items: { id: string; qty: number }[] = [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      items = parsed
        .map((i) => ({ id: String((i as { id?: unknown })?.id ?? ""), qty: Number((i as { qty?: unknown })?.qty) }))
        .filter((i) => /^[0-9a-f-]{36}$/i.test(i.id) && Number.isFinite(i.qty) && i.qty > 0)
        .slice(0, MAX);
    }
  } catch {
    return null;
  }
  return items;
}

export async function addCartLines(quoteId: string, raw: string): Promise<{ added: number; skipped: string[] }> {
  const items = parseCart(raw);
  if (!items?.length) return { added: 0, skipped: [] };

  const supabase = await createClient();
  const { data: products } = await supabase.from("products").select("id, name, is_active").in("id", items.map((i) => i.id));
  const byId = new Map((products ?? []).map((p) => [p.id, p]));
  const skipped: string[] = [];
  const rows: { quote_id: string; product_id: string; description: string; quantity: number; unit_price: number; discount: number; sort_order: number }[] = [];
  for (const item of items) {
    const product = byId.get(item.id);
    if (!product?.is_active) continue;
    const { data: price } = await supabase.rpc("quote_line_price", { p_quote: quoteId, p_product: item.id });
    const unitPrice = (price as { unit_price: number | null } | null)?.unit_price;
    if (unitPrice === null || unitPrice === undefined) {
      skipped.push(product.name);
      continue;
    }
    rows.push({ quote_id: quoteId, product_id: item.id, description: product.name, quantity: item.qty, unit_price: unitPrice, discount: 0, sort_order: rows.length + 1 });
  }
  if (rows.length) {
    const { error } = await supabase.from("quote_line_items").insert(rows);
    if (error) return { added: 0, skipped: [...skipped, ...rows.map((r) => r.description)] };
  }
  return { added: rows.length, skipped };
}

/**
 * Lo mismo para un pedido directo (sin cotización): cada producto entra con el precio de la lista del pedido y, si
 * esa es la lista propia del cliente y no lo trae, con el de la lista de su canal.
 */
export async function addCartLinesToOrder(orderId: string, raw: string): Promise<{ added: number; skipped: string[] }> {
  const items = parseCart(raw);
  if (!items?.length) return { added: 0, skipped: [] };
  const supabase = await createClient();
  const { data: order } = await supabase.from("orders").select("price_book_id, account_id, currency").eq("id", orderId).maybeSingle();
  if (!order?.price_book_id) return { added: 0, skipped: [] };
  const ids = items.map((i) => i.id);
  const { data: fallback } = order.account_id
    ? await supabase.rpc("channel_price_book", { p_account: order.account_id, p_currency: order.currency })
    : { data: null };
  const books = [order.price_book_id, ...(fallback && fallback !== order.price_book_id ? [fallback as string] : [])];
  const [{ data: products }, { data: entries }] = await Promise.all([
    supabase.from("products").select("id, name, is_active").in("id", ids),
    supabase.from("price_book_entries").select("product_id, price_book_id, unit_price").in("price_book_id", books).in("product_id", ids).eq("is_active", true),
  ]);
  const byId = new Map((products ?? []).map((p) => [p.id, p]));
  const priceOf = (productId: string) => {
    for (const book of books) {
      const entry = (entries ?? []).find((e) => e.product_id === productId && e.price_book_id === book);
      if (entry) return entry.unit_price;
    }
    return null;
  };
  const skipped: string[] = [];
  const rows: { order_id: string; product_id: string; description: string; quantity: number; unit_price: number; discount: number; sort_order: number }[] = [];
  for (const item of items) {
    const product = byId.get(item.id);
    if (!product?.is_active) continue;
    const unitPrice = priceOf(item.id);
    if (unitPrice === null) {
      skipped.push(product.name);
      continue;
    }
    rows.push({ order_id: orderId, product_id: item.id, description: product.name, quantity: item.qty, unit_price: unitPrice, discount: 0, sort_order: rows.length + 1 });
  }
  if (rows.length) {
    const { error } = await supabase.from("order_items").insert(rows);
    if (error) return { added: 0, skipped: [...skipped, ...rows.map((r) => r.description)] };
  }
  return { added: rows.length, skipped };
}
