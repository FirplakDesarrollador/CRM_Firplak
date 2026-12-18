import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { getPrices } from "@/lib/products/price-context";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Precios de los productos de la selección en una lista: /api/productos/precios?lista=<id>&ids=<id>,<id>
 * La base solo deja leer las listas de los canales del usuario: pedir otra devuelve 404.
 */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  const params = request.nextUrl.searchParams;
  const lista = params.get("lista") ?? "";
  const ids = (params.get("ids") ?? "").split(",").filter((id) => UUID.test(id)).slice(0, 100);
  if (!UUID.test(lista)) return NextResponse.json({ error: "Lista no válida" }, { status: 400 });
  const supabase = await createClient();
  const { data: book } = await supabase.from("price_books").select("id, name, currency, channel, market").eq("id", lista).eq("is_active", true).maybeSingle();
  if (!book) return NextResponse.json({ error: "Lista no encontrada" }, { status: 404 });
  return NextResponse.json({
    book: { id: book.id, name: book.name, currency: book.currency, market: book.market, withTax: book.channel === "Canal B2C" },
    prices: await getPrices(book.id, ids),
  }, { headers: { "Cache-Control": "private, no-store" } });
}
