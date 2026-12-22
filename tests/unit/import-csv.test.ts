import { describe, expect, it } from "vitest";
import type { FieldDef } from "@/lib/objects";
import { normalizeHeader, parseCsv, toCsv } from "@/lib/import/csv";
import { convertCell, parseDateValue } from "@/lib/import/convert";

describe("import/csv.ts y import/convert.ts — importación CSV y conversión de celdas", () => {
  it("detecta delimitador, limpia BOM y respeta comillas escapadas", () => {
    const csv = '\uFEFFNombre;Ciudad;Nota\r\n"Firplak S.A.";Medellín;"Línea ""A"""\r\n';
    const parsed = parseCsv(csv);
    expect(parsed.delimiter).toBe(";");
    expect(parsed.headers).toEqual(["Nombre", "Ciudad", "Nota"]);
    expect(parsed.rows).toEqual([["Firplak S.A.", "Medellín", 'Línea "A"']]);
  });

  it("genera CSV escapando delimitadores y comillas y normaliza encabezados", () => {
    const out = toCsv([["Nombre", "Nota"], ["Obra;1", 'Tipo "B"']]);
    expect(out).toBe('\uFEFFNombre;Nota\n"Obra;1";"Tipo ""B"""');
    expect(normalizeHeader("Fecha de Cierre (Estimada)!")).toBe("fechadecierreestimada");
  });

  it("parsea fechas en formatos ISO y DD/MM/AAAA", () => {
    expect(parseDateValue("31/12/2026")).toBe("2026-12-31");
    expect(parseDateValue("2026-4-5")).toBe("2026-04-05");
    expect(parseDateValue("15-08-2026")).toBe("2026-08-15");
    expect(parseDateValue("no-es-fecha")).toBeNull();
  });

  it("convierte celdas según el tipo de campo y reporta errores descriptivos", () => {
    const dateField: FieldDef = { name: "close_date", label: "Cierre", type: "date" };
    const boolField: FieldDef = { name: "active", label: "Activo", type: "checkbox" };
    const emailField: FieldDef = { name: "email", label: "Correo", type: "email" };
    const selectField: FieldDef = {
      name: "priority",
      label: "Prioridad",
      type: "select",
      options: ["high", "normal"],
      optionLabels: { high: "Alta", normal: "Normal" },
    };

    expect(convertCell(dateField, "05/03/2026")).toEqual({ ok: true, value: "2026-03-05" });
    expect(convertCell(dateField, "invalida").ok).toBe(false);
    expect(convertCell(boolField, "Sí")).toEqual({ ok: true, value: true });
    expect(convertCell(boolField, "no")).toEqual({ ok: true, value: false });
    expect(convertCell(emailField, "Ventas@Firplak.com")).toEqual({ ok: true, value: "ventas@firplak.com" });
    expect(convertCell(emailField, "correo-malo").ok).toBe(false);
    expect(convertCell(selectField, "Alta")).toEqual({ ok: true, value: "high" });
  });
});
