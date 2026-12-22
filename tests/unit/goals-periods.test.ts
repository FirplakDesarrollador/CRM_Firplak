import { describe, expect, it } from "vitest";
import {
  elapsedFraction,
  GOAL_COLUMNS,
  periodEnd,
  periodLabel,
  periodStart,
  shiftPeriod,
} from "@/lib/goals/periods";

describe("goals/periods.ts — periodos de metas comerciales", () => {
  it("normaliza inicio, fin y desplazamiento de mes, trimestre y año", () => {
    expect(periodStart("month", "2026-05-19")).toBe("2026-05-01");
    expect(periodStart("quarter", "2026-05-19")).toBe("2026-04-01");
    expect(periodStart("year", "2026-05-19")).toBe("2026-01-01");

    expect(periodEnd("month", "2026-02-01")).toBe("2026-02-28");
    expect(periodEnd("quarter", "2026-04-01")).toBe("2026-06-30");
    expect(periodEnd("year", "2026-01-01")).toBe("2026-12-31");

    expect(shiftPeriod("month", "2026-12-01", 1)).toBe("2027-01-01");
    expect(shiftPeriod("quarter", "2026-01-01", -1)).toBe("2025-10-01");
  });

  it("formatea etiquetas de periodo en español e inglés", () => {
    expect(periodLabel("month", "2026-04-01", "es")).toBe("abril 2026");
    expect(periodLabel("month", "2026-04-01", "en")).toBe("April 2026");
    expect(periodLabel("quarter", "2026-07-01", "es")).toBe("T3 2026");
    expect(periodLabel("quarter", "2026-07-01", "en")).toBe("Q3 2026");
    expect(periodLabel("year", "2026-01-01")).toBe("2026");
  });

  it("calcula fracción transcurrida en periodos pasados y futuros", () => {
    expect(elapsedFraction("year", "2020-01-01")).toBe(1);
    expect(elapsedFraction("year", "2099-01-01")).toBe(0);
  });

  it("incluye la columna USD para facturación exterior junto a COP", () => {
    const invoiced = GOAL_COLUMNS.filter((c) => c.key === "invoiced_amount");
    expect(invoiced.map((c) => c.currency)).toEqual(["COP", "USD"]);
  });
});
