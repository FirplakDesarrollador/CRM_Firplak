import type { SalesFilters } from "./sales";

/** Sin nada elegido en ningún tablero. (Aparte de `sales.ts`, que solo puede exportar acciones de servidor.) */
export const NO_FILTERS: SalesFilters = { channels: [], zones: [], sellers: [], families: [], groups: [], countries: [], customers: [], months: [] };
