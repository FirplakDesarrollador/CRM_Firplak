import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { canSystem } from "@/lib/permissions";
import { isObjectKey } from "@/lib/objects";
import { getObjectDef } from "@/lib/records/data";
import { runReport } from "@/lib/reports/engine";
import { parseDefinition } from "@/lib/reports/types";

const escape = (s: string) => (/[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** Exporta el resumen de un informe (filas × columnas) a CSV. */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!canSystem(user.access, "export")) return NextResponse.json({ error: "Sin permiso para exportar" }, { status: 403 });
  const sp = request.nextUrl.searchParams;
  const object = sp.get("objeto") ?? "";
  if (!isObjectKey(object)) return NextResponse.json({ error: "Objeto no válido" }, { status: 400 });
  const report = parseDefinition(sp.get("def"));
  const def = await getObjectDef(object);
  const result = await runReport(def, report, user.id);
  // Un archivo que parece completo sin serlo es peor que ninguno: si la consulta falló o faltan registros, no se descarga.
  if (result.error) return new NextResponse(`No se pudo generar el informe: ${result.error}`, { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  if (result.truncated) {
    return new NextResponse(`El informe supera los ${result.count} registros que se pueden exportar. Agrega filtros para acotarlo y vuelve a exportar.`,
      { status: 422, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  const g1 = def.fields.find((f) => f.name === report.groupBy);

  // Los importes llevan su moneda; con más de una, cada moneda trae sus propias filas y no hay total que las mezcle.
  const parts = result.parts ?? [{ currency: result.currency ?? "", result }];
  const money = result.isMoney;
  const cols = [...new Map(parts.flatMap((p) => p.result.columns).map((c) => [c.key, c])).values()];
  const lines = [
    [g1?.label ?? "Grupo", ...(money ? ["Moneda"] : []), ...cols.map((c) => c.label), result.measureLabel, "Registros"].map(escape).join(";"),
    ...parts.flatMap((p) => p.result.groups.map((g) => [g.label, ...(money ? [p.currency] : []), ...cols.map((c) => String(g.cells[c.key]?.value ?? "")), String(g.value), String(g.count)].map(escape).join(";"))),
  ];
  const name = (sp.get("nombre") ?? "informe").normalize("NFD").replace(/[^\w-]+/g, "-").toLowerCase();
  return new NextResponse(`﻿${lines.join("\n")}`, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.csv"` },
  });
}
