// Va en un archivo aparte (sin "use client"): lo usan la página del servidor y la gráfica del navegador.

/** Acumulado al cierre de cada día del periodo: lo facturado hasta ese día y lo que ya se espera facturar hasta él. */
export type RealDay = { date: string; invoiced: number; backlog: number; opportunities: number; projected: number };

/**
 * Las capas del pronóstico, de abajo hacia arriba: lo más seguro primero. Colores de «Tendencia del pronóstico».
 * La proyección estadística no es un compromiso de nadie (sale del promedio de ventas): va rayada para que no se
 * confunda con lo que ya está puesto.
 */
export const REAL_LAYERS = [
  { key: "invoiced", label: "Facturado", color: "var(--success)", hatch: false },
  { key: "backlog", label: "Pedidos y entregas abiertos", color: "var(--chart-commit)", hatch: false },
  { key: "opportunities", label: "Oportunidades", color: "var(--chart-best)", hatch: false },
  { key: "projected", label: "Proyección estadística", color: "var(--chart-projected)", hatch: true },
] as const;

/** Fondo CSS de una capa: liso, o rayado en diagonal si es una proyección. */
export const layerBackground = (l: { color: string; hatch: boolean }) => (l.hatch
  ? `repeating-linear-gradient(135deg, ${l.color} 0 3px, color-mix(in srgb, ${l.color} 38%, transparent) 3px 6px)`
  : l.color);
