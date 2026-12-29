import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { getObject, isObjectKey } from "@/lib/objects";
import { untypedClient } from "@/lib/records/data";
import { applySearch, rankedIds, similarIds } from "@/lib/records/filters";

/** La cuenta de una oportunidad, con lo que el formulario necesita de ella: su Mercado (moneda) y su Canal. */
const accountOf = (a: { id: string; name: string; market: string | null; industry: string | null }) =>
  ({ id: String(a.id), label: String(a.name), market: a.market ?? null, channel: a.industry ?? null });

/** Búsqueda para campos de relación: /api/lookup?object=accounts&q=casa&account=<id> */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });

  const params = request.nextUrl.searchParams;
  const object = params.get("object") ?? "";
  if (!isObjectKey(object)) return NextResponse.json({ error: "Objeto no válido" }, { status: 400 });
  const def = getObject(object);
  const term = (params.get("q") ?? "").replace(/[,()"'\\%*]/g, " ").trim();
  const account = params.get("account");

  const db = await untypedClient();
  const subtitle: Record<string, string> = {
    accounts: "account_type, billing_city, sap_card_code",
    contacts: "title, email",
    opportunities: "close_date, amount",
    activities: "activity_type, due_date",
    leads: "company, status",
    products: "product_code, family",
    quotes: "quote_number, status",
    orders: "order_number, status",
    cases: "case_number, status",
    campaigns: "campaign_type, status",
  };
  // Lo que el formulario necesita de lo elegido: el Mercado y el Canal de una cuenta; la cuenta de una oportunidad.
  const extra = object === "accounts" ? ", market, industry, business_unit"
    : object === "opportunities" ? ", account:accounts!opportunities_account_id_fkey(id, name, market, industry)" : "";
  // Con texto, lo más parecido primero (`search_ranked`); se piden más de diez porque los filtros de abajo quitan algunos.
  const ranked = term ? await rankedIds(db, def, term, 80) : [];
  let query = db.from(def.table).select(`id, ${def.nameField}, ${subtitle[object]}${extra}`).limit(ranked.length ? 80 : 10).order(def.nameField);
  // Por todas las columnas de búsqueda del objeto: p. ej. un producto por su referencia o una cuenta por su NIT.
  query = ranked.length ? query.in("id", ranked) : applySearch(query, def, term, await similarIds(db, def, term));
  if (object === "products") query = query.eq("is_active", true);
  if (account && /^[0-9a-f-]{36}$/i.test(account) && object === "opportunities") query = query.eq("account_id", account);
  if (account && /^[0-9a-f-]{36}$/i.test(account) && object === "contacts") {
    // Los de la cuenta y los compartidos con ella (la sucursal del mismo cliente en la otra unidad de negocio).
    const { data: links } = await db.from("contact_accounts").select("contact_id").eq("account_id", account);
    const shared = ((links ?? []) as { contact_id: string }[]).map((link) => link.contact_id);
    query = shared.length ? query.or(`account_id.eq.${account},id.in.(${shared.join(",")})`) : query.eq("account_id", account);
  }
  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  const position = new Map(ranked.map((id, i) => [id, i]));
  const found = ((data ?? []) as unknown as Record<string, unknown>[])
    .sort((a, b) => (position.get(String(a.id)) ?? 0) - (position.get(String(b.id)) ?? 0)).slice(0, 10);
  const results = found.map((r) => ({
    id: String(r.id),
    label: String(r[def.nameField] ?? ""),
    // Una cuenta de CEFI lo dice primero: el mismo cliente puede tener otra sucursal con el mismo nombre.
    sub: [object === "accounts" && r.business_unit === "CEFI" ? "CEFI" : null, ...subtitle[object].split(", ").map((k) => r[k])].filter(Boolean).join(" · "),
    ...(object === "accounts" ? { market: (r.market as string | null) ?? null, channel: (r.industry as string | null) ?? null } : {}),
    ...(object === "opportunities" && r.account
      ? { account: accountOf(r.account as { id: string; name: string; market: string | null; industry: string | null }) } : {}),
  }));
  // Donde el campo lo pide (la cuenta de una cotización), también los prospectos sin convertir que coinciden:
  // todavía no son cuenta, y elegir uno lleva a crearla para cotizarle.
  if (object === "accounts" && params.get("leads") === "1" && term) {
    const leadQuery = db.from("leads").select("id, full_name, company, city").eq("is_converted", false).limit(5).order("company");
    const { data: leads } = await applySearch(leadQuery, getObject("leads"), term);
    for (const l of (leads ?? []) as unknown as Record<string, unknown>[]) {
      results.push({ id: String(l.id), label: String(l.company ?? l.full_name ?? ""), sub: [l.full_name, l.city].filter(Boolean).join(" · "), lead: true } as (typeof results)[number]);
    }
  }
  return NextResponse.json({ results });
}
