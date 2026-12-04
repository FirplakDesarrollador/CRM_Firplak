// Va en un archivo aparte (sin "use client"): lo usan la página del servidor y los tableros del navegador.

/** Filtros de pantalla de Pronóstico: lo elegido aplica al titular, las capas, la gráfica, los tableros y la composición. */
export type ScreenFilters = {
  market: "nacional" | "internacional" | null; channel: string | null; zone: string | null;
  seller: string | null; group: string | null; country: string | null;
};
export type FilterKey = keyof ScreenFilters;

/** Nombre de cada filtro en la dirección de la página. */
export const FILTER_PARAMS: Record<FilterKey, string> = {
  market: "mercado", channel: "canal", zone: "zona", seller: "vendedor", group: "grupo", country: "pais",
};
export const FILTER_KEYS = Object.keys(FILTER_PARAMS) as FilterKey[];

/** Los filtros que vienen en la dirección de la página. */
export function readFilters(sp: Record<string, string | string[] | undefined>): ScreenFilters {
  const one = (key: FilterKey) => {
    const v = sp[FILTER_PARAMS[key]];
    return typeof v === "string" && v.trim() && v.length <= 120 ? v : null;
  };
  const market = one("market");
  return {
    market: market === "nacional" || market === "internacional" ? market : null,
    channel: one("channel"), zone: one("zone"), seller: one("seller"), group: one("group"), country: one("country"),
  };
}

/** Solo lo elegido, como lo recibe la base de datos; nada si no hay filtros. */
export function activeFilters(f: ScreenFilters): Record<string, string> | null {
  const on = Object.fromEntries(FILTER_KEYS.filter((k) => f[k]).map((k) => [k, f[k] as string]));
  return Object.keys(on).length ? on : null;
}

/** Lo elegido, como parámetros de la dirección. */
export function filterQuery(f: ScreenFilters): Record<string, string> {
  return Object.fromEntries(FILTER_KEYS.filter((k) => f[k]).map((k) => [FILTER_PARAMS[k], f[k] as string]));
}

/** El segmento de un constructor se guarda con su prefijo; en pantalla va solo el segmento. */
export const cleanKey = (key: string) => key.replace(/^Constructores · /, "");
