// Va en un archivo aparte (sin "use client"): lo usan la página del servidor y la gráfica del navegador.

/** Acumulado al cierre de cada día del periodo: lo facturado hasta ese día y lo que ya se espera facturar hasta él. */
export type RealDay = { date: string; invoiced: number; backlog: number; opportunities: number; projected: number };

/**
 * Las capas del pronóstico, de abajo hacia arriba: lo más seguro primero. Colores de «Tendencia del pronóstico».
 * La proyección estadística no es un compromiso de nadie (sale del promedio de ventas): va en naranja vivo, un
 * color que no usa ninguna otra capa, para que no se confunda con lo que ya está puesto.
 */
export const REAL_LAYERS = [
  // En la sala de mando lo facturado va en hielo, como en Indicadores: es la misma cifra.
  { key: "invoiced", label: "Facturado", color: "var(--chart-invoiced, var(--success))" },
  { key: "backlog", label: "Pedidos y entregas abiertos", color: "var(--chart-commit)" },
  { key: "opportunities", label: "Oportunidades", color: "var(--chart-best)" },
  { key: "projected", label: "Proyección estadística", color: "var(--chart-projected)" },
] as const;

/** Fondo CSS de una capa: su color con la línea de luz de Indicadores (sombra al inicio, claro al final). */
export const layerBackground = (l: { color: string }) =>
  `linear-gradient(90deg, rgba(0, 0, 0, 0.22), rgba(0, 0, 0, 0) 50%, rgba(255, 255, 255, 0.3)), ${l.color}`;
