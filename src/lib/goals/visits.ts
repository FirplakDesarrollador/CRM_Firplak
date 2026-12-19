import { FOCUS_LINES } from "@/lib/objects/picklists";

/** Una fila de `visit_focus_summary`: línea '' = total del asesor; 'Sin enfoque' = visitas sin casilla marcada. */
export type VisitRow = { user_id: string; user_name: string; focus_line: string; visits: number; target: number | null };
export type VisitCell = { visits: number; target: number | null };
export type VisitSummary = { total: VisitCell; lines: { line: string; visits: number; target: number | null }[]; none: number };

const NONE = "Sin enfoque";

/** Suma las filas (de uno o de varios asesores): el total, cada línea en su orden y las visitas sin enfoque. */
export function summarizeVisits(rows: VisitRow[]): VisitSummary {
  const cell = (line: string): VisitCell => {
    const own = rows.filter((r) => r.focus_line === line);
    const targets = own.filter((r) => r.target !== null);
    return { visits: own.reduce((sum, r) => sum + Number(r.visits), 0), target: targets.length ? targets.reduce((sum, r) => sum + Number(r.target), 0) : null };
  };
  return { total: cell(""), lines: FOCUS_LINES.map((line) => ({ line, ...cell(line) })), none: cell(NONE).visits };
}

/** Las mismas filas, por asesor, en orden alfabético. */
export function visitsByUser(rows: VisitRow[]): { id: string; name: string; summary: VisitSummary }[] {
  const ids = [...new Set(rows.map((r) => r.user_id))];
  return ids
    .map((id) => ({ id, name: rows.find((r) => r.user_id === id)!.user_name, summary: summarizeVisits(rows.filter((r) => r.user_id === id)) }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}
