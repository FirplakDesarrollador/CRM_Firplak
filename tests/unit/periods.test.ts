import { describe, expect, it } from "vitest";
import { PERIODS, resolvePeriod } from "@/lib/periods";

describe("periods.ts — resolución de rangos de fechas", () => {
  it("expone el catálogo base de periodos", () => {
    expect(PERIODS.this_month).toBe("Este mes");
    expect(PERIODS.custom).toBe("Personalizado");
  });

  it("respeta un rango personalizado válido", () => {
    expect(resolvePeriod("custom", "2026-01-01", "2026-01-31")).toEqual({
      from: "2026-01-01",
      to: "2026-01-31",
      period: "custom",
    });
  });

  it("rechaza rangos personalizados invertidos o malformados y cae a this_year", () => {
    const inverted = resolvePeriod("custom", "2026-05-10", "2026-05-01");
    expect(inverted.period).toBe("this_year");
    expect(inverted.from <= inverted.to).toBe(true);

    const invalid = resolvePeriod("custom", "bad-date", "2026-05-01");
    expect(invalid.period).toBe("this_year");
  });

  it("resuelve last_month y last_12 con fechas ISO válidas", () => {
    const iso = /^\d{4}-\d{2}-\d{2}$/;
    const lastMonth = resolvePeriod("last_month");
    expect(lastMonth.period).toBe("last_month");
    expect(lastMonth.from).toMatch(iso);
    expect(lastMonth.to).toMatch(iso);
    expect(lastMonth.from <= lastMonth.to).toBe(true);

    const last12 = resolvePeriod("last_12");
    expect(last12.period).toBe("last_12");
    expect(last12.from).toMatch(iso);
    expect(last12.to).toMatch(iso);
    expect(last12.from < last12.to).toBe(true);
  });
});
