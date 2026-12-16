"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { canSystem } from "@/lib/permissions";
import type { FormState } from "@/lib/records/form";
import { todayISO } from "@/lib/format";

/**
 * Un periodo que llega más allá de hoy («este año», «este trimestre») se corta en hoy: así el crecimiento
 * compara lo que va del periodo con esas mismas fechas del año anterior, y no con el periodo anterior completo.
 */
const upToToday = (to: string) => { const today = todayISO(); return to > today ? today : to; };

export type SalesBranch = {
  card_code: string; customer_name: string | null; seller: string | null; amount: number; prev: number | null; account_id: string | null;
  /** Mercado internacional: lo mismo en dólares, con la TRM del día de cada factura. */
  usd: number | null; prev_usd: number | null;
};
/** Lo elegido en cada tablero: los demás tableros muestran solo lo de esta selección. */
export type SalesFilters = {
  channels: string[]; zones: string[]; sellers: string[]; families: string[]; groups: string[]; countries: string[]; customers: string[];
  /** Meses elegidos en «Ventas facturadas por mes», como `YYYY-MM`. */
  months: string[];
};
/** Mercado: nacional, internacional (zona Exterior o cliente del exterior) o todo. */
export type SalesMarket = "national" | "international" | null;
export type SalesSlice = {
  key: string; amount: number; prev: number | null; customers: number;
  /** Lo vendido al exterior en dólares, con la TRM del día de cada factura (sin valor en lo nacional). */
  usd?: number | null; prev_usd?: number | null;
  /** Solo en asesores: el usuario del CRM relacionado con ese vendedor de SAP. */
  user?: string | null;
};
/** `prev` y `prev_usd`: venta del periodo de comparación (nulo si no hay con qué comparar; 0 si el cliente es nuevo). */
export type SalesCountryCustomer = { key: string; names: string[] | null; amount: number; usd: number | null; branches: number; prev: number | null; prev_usd: number | null };
export type SalesSummary = {
  total: number; total_prev: number | null; invoices: number; customers: number; loaded_at: string | null;
  /** Mercado internacional: el total y su comparación en dólares. */
  total_usd?: number | null; total_prev_usd?: number | null; top_total_usd?: number | null;
  /** Ventas al exterior sin TRM de su día, en el periodo y en la comparación: con alguna, no hay lectura en dólares. */
  usd_gaps?: { cur: number; ref: number };
  /**
   * Contra qué se compara: las mismas fechas del año anterior o, cuando el periodo es un solo mes, el promedio de
   * los meses anteriores de ese año en los mismos días del mes (`day_to` 31 = mes completo).
   */
  compare: { mode: "year" | "average"; from: string; to: string; months: number; available: boolean; day_from: number; day_to: number };
  /** `late`: lo facturado en los últimos siete días de ese mes (carga de fin de mes). */
  by_month: { month: string; amount: number; late?: number; usd?: number | null; late_usd?: number | null }[];
  /** Venta por día del periodo (`cur`) y de su comparación (`ref`); `d` es el día contado desde el inicio de cada uno. */
  by_day?: { d: number; cur: number; ref: number; usd?: number | null; ref_usd?: number | null }[];
  by_channel: SalesSlice[];
  by_zone: SalesSlice[];
  by_seller: SalesSlice[];
  /** Familia de productos, y subgrupo de cliente (segmento en constructores del mercado nacional). */
  by_family: SalesSlice[];
  by_group: SalesSlice[];
  /** Solo mercado internacional: el territorio de SAP es el país. */
  by_country: SalesSlice[];
  /** Total del mercado internacional con la selección de los demás tableros. */
  intl: { amount: number; usd: number | null; prev: number | null; prev_usd: number | null; customers: number } | null;
  /** Desde qué fecha hay TRM para pasar a dólares. */
  usd_from: string | null;
  top: { key: string; amount: number; prev: number | null; branches: number; names: string[] | null; crm_name: string | null; usd?: number | null; prev_usd?: number | null }[];
  /** Venta de todos los clientes con la selección de los demás tableros: base de la participación de cada cliente. */
  top_total: number;
};

/** Resumen de ventas reales del periodo, con la selección de los tableros (lo que la persona puede ver). */
export async function loadSalesSummary(from: string, to: string, owner: string | null, filters: SalesFilters, market: SalesMarket = null): Promise<SalesSummary | null> {
  return (await loadSalesSummaryChecked(from, to, owner, filters, market)).data;
}

/**
 * Lo mismo, pero dice si la consulta falló: quien pinta una cifra necesita distinguir «no hay ventas» de «no se pudo
 * consultar», para no mostrar un cero ni dejar a la vista cifras de otra selección.
 */
export async function loadSalesSummaryChecked(from: string, to: string, owner: string | null, filters: SalesFilters, market: SalesMarket = null): Promise<{ ok: boolean; data: SalesSummary | null }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("sap_sales_dashboard", {
    p_from: from, p_to: upToToday(to), p_top: 30, p_owner: owner ?? undefined, p_market: market ?? undefined, p_filters: filters,
  });
  return { ok: !error, data: (data as unknown as SalesSummary | null) ?? null };
}

/** Sucursales de un grupo de clientes con su venta del periodo y su comparación. */
export async function loadSalesGroup(key: string, from: string, to: string, owner: string | null, filters: SalesFilters, market: SalesMarket = null): Promise<SalesBranch[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("sap_sales_branches", {
    p_key: key, p_from: from, p_to: upToToday(to), p_owner: owner ?? undefined, p_market: market ?? undefined, p_filters: filters,
  });
  const num = (v: number | null) => (v === null ? null : Number(v));
  return (data ?? []).map((r) => ({ ...r, amount: Number(r.amount), prev: num(r.prev), usd: num(r.usd), prev_usd: num(r.prev_usd) }));
}

/** Principales clientes de un país del mercado internacional en el periodo, en pesos y en dólares. */
/** Número, o nulo si no viene (también cuando la base todavía no devuelve la columna). */
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export async function loadSalesCountry(country: string, from: string, to: string, owner: string | null, filters: SalesFilters): Promise<SalesCountryCustomer[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("sap_sales_country_detail", {
    p_country: country, p_from: from, p_to: upToToday(to), p_owner: owner ?? undefined, p_filters: filters,
  });
  return (data ?? []).map((r) => ({ key: r.key, names: r.names, amount: Number(r.amount), usd: r.usd === null ? null : Number(r.usd), branches: Number(r.branches), prev: num(r.prev), prev_usd: num(r.prev_usd) }));
}

/** Ficha de un país o una zona para el mapa: familias del periodo y 12 meses frente a los mismos del año anterior. */
export type SalesPlaceProfile = {
  families: { key: string; amount: number; usd: number | null; prev: number | null; prev_usd: number | null }[];
  months: { month: string; amount: number; usd: number; prev: number; prev_usd: number }[];
};

/** Ranking de familias y tendencia de 12 meses de un país (mercado internacional) o de una zona (nacional). */
export async function loadSalesPlace(place: { country?: string; zone?: string }, from: string, to: string, owner: string | null, filters: SalesFilters): Promise<SalesPlaceProfile> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("sap_sales_place_profile", {
    // La función recibe uno de los dos; el otro va nulo.
    p_country: (place.country ?? null) as unknown as string, p_zone: (place.zone ?? null) as unknown as string,
    p_from: from, p_to: upToToday(to), p_owner: owner ?? undefined, p_filters: filters,
  });
  const raw = (data ?? {}) as { families?: { key: string; amount: number; usd: number | null; prev?: number | null; prev_usd?: number | null }[]; months?: SalesPlaceProfile["months"] };
  return {
    families: (raw.families ?? []).map((f) => ({ key: f.key, amount: Number(f.amount), usd: f.usd === null ? null : Number(f.usd), prev: num(f.prev), prev_usd: num(f.prev_usd) })),
    months: (raw.months ?? []).map((m) => ({ month: m.month, amount: Number(m.amount), usd: Number(m.usd), prev: Number(m.prev), prev_usd: Number(m.prev_usd) })),
  };
}

export type HealthStatus = "active" | "risk" | "inactive" | "lost" | "occasional";
/**
 * Salud de la base de clientes por la frecuencia de compra de cada uno, en los 12 meses completos antes de `ref`
 * (`YYYY-MM`, el mes en curso). `amount`: venta de esos 12 meses; en un perdido, la de los 12 meses anteriores.
 */
export type CustomerHealth = {
  ref: string;
  groups: { key: HealthStatus; customers: number; amount: number; usd?: number | null }[];
  /** A quién atender: en riesgo, inactivos y perdidos, por lo que pesan. `interval`: cada cuántos meses compra. */
  list: { key: string; name: string | null; status: HealthStatus; interval: number | null; last: string | null; gap: number | null; amount: number; usd?: number | null }[];
};

/** Salud de la base de clientes con la selección de los tableros (menos la de meses: siempre mira 12 meses). */
export async function loadCustomerHealth(owner: string | null, filters: SalesFilters, market: SalesMarket = null): Promise<CustomerHealth | null> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("sap_customer_health", { p_owner: owner ?? undefined, p_market: market ?? undefined, p_filters: filters });
  return (data as unknown as CustomerHealth | null) ?? null;
}

/** Qué departamentos forman cada zona comercial (Configuración → Territorios), para pintar Colombia por zonas. */
export async function loadZoneDepartments(): Promise<{ zone: string; department: string }[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("zone_places").select("zone, department").is("city", null);
  return data ?? [];
}

/** Relaciona un vendedor de SAP con un usuario del CRM: a ese usuario se le cuentan sus ventas. */
export async function saveSapSeller(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user || !canSystem(user.access, "customize")) return { message: "No tienes permiso para esta configuración." };
  const seller = String(fd.get("seller") ?? "");
  const userId = String(fd.get("user_id") ?? "") || null;
  const supabase = await createClient();
  const { error } = await supabase.from("sap_sellers").update({ user_id: userId }).eq("seller", seller);
  if (error) return { message: error.message };
  revalidatePath("/configuracion/sap");
  return { ok: true, message: "Guardado" };
}
