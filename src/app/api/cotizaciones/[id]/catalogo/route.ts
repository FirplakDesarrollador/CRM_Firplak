import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { untypedClient } from "@/lib/records/data";

const FILTERS = ["family", "item_group", "design", "color", "size"] as const;

/**
 * Catálogo para agregar productos a una cotización: lo que coincide con el texto y los filtros, con el precio de la
 * lista de esa cotización y las opciones de cada filtro (función `quote_product_picker`).
 * /api/cotizaciones/<id>/catalogo?q=mueble+60&family=Baño&color=Blanco&precio=1&offset=0
 */
export async function GET(request: NextRequest, ctx: RouteContext<"/api/cotizaciones/[id]/catalogo">) {
  const [{ id }, user] = await Promise.all([ctx.params, getCurrentUser()]);
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Cotización no válida" }, { status: 400 });
  const params = request.nextUrl.searchParams;
  const filters: Record<string, string> = {};
  for (const key of FILTERS) {
    const value = (params.get(key) ?? "").trim().slice(0, 120);
    if (value) filters[key] = value;
  }
  const db = await untypedClient();
  const { data, error } = await db.rpc("quote_product_picker", {
    p_quote: id,
    p_term: (params.get("q") ?? "").trim().slice(0, 120),
    p_filters: filters,
    p_only_priced: params.get("precio") !== "0",
    p_limit: 30,
    p_offset: Math.max(0, Number(params.get("offset")) || 0),
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  if (!data) return NextResponse.json({ error: "Cotización no encontrada" }, { status: 404 });
  return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
}
