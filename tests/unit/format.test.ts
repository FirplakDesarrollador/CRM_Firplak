import { describe, expect, it } from "vitest";
import {
  addDaysISO,
  dayISO,
  formatCompactCurrency,
  formatCompactUsd,
  formatCurrency,
  formatDate,
  formatMillions,
  formatMonth,
  formatNumber,
  formatPercent,
  formatQuantityUnit,
  initials,
  plural,
  readableDates,
} from "@/lib/format";

describe("format.ts — formato numérico y moneda Firplak", () => {
  it("formatea pesos completos y negativos entre paréntesis", () => {
    expect(formatCurrency(376219200)).toBe("$376,219,200");
    expect(formatCurrency(-150000)).toBe("($150,000)");
    expect(formatCurrency(2500, "USD")).toBe("$2,500 USD");
    expect(formatCurrency(null)).toBe("—");
    expect(formatCurrency("")).toBe("—");
  });

  it("formatea millones para tarjetas de indicador", () => {
    expect(formatMillions(3684000000)).toEqual({ value: "3,684", unit: "Millones COP" });
    expect(formatMillions(12500000)).toEqual({ value: "12.5", unit: "Millones COP" });
    expect(formatMillions(-1904000000)).toEqual({ value: "(1,904)", unit: "Millones COP" });
  });

  it("formatea cifras abreviadas en COP y USD", () => {
    expect(formatCompactCurrency(2140000000)).toBe("$2,140 M");
    expect(formatCompactCurrency(850000)).toBe("$850 mil");
    expect(formatCompactCurrency(-450)).toBe("($450)");
    expect(formatCompactCurrency(undefined)).toBe("—");

    expect(formatCompactUsd(1350000)).toBe("US$1.35 M");
    expect(formatCompactUsd(420000)).toBe("US$420 mil");
    expect(formatCompactUsd(-500)).toBe("(US$500)");
    expect(formatCompactUsd(null)).toBe("—");
  });

  it("formatea números, porcentajes, plurales y unidades", () => {
    expect(formatNumber(1234.56)).toBe("1,234.56");
    expect(formatNumber(-42)).toBe("(42)");
    expect(formatPercent(91.44)).toBe("91.4%");
    expect(formatPercent(-3.2)).toBe("(3.2%)");

    expect(plural(1, "pedido", "pedidos")).toBe("pedido");
    expect(plural(0, "pedido", "pedidos")).toBe("pedidos");
    expect(plural(5, "pedido", "pedidos")).toBe("pedidos");

    expect(formatQuantityUnit(1, "unidad")).toBe("1 unidad");
    expect(formatQuantityUnit(400, "unidad")).toBe("400 unidades");
    expect(formatQuantityUnit(12, "M2")).toBe("12 M2");
  });

  it("formatea fechas en español e inglés sin desplazamiento de zona horaria", () => {
    expect(formatDate("2026-04-13")).toBe("13 abr 2026");
    expect(formatDate("2026-04-13", "en")).toBe("Apr 13, 2026");
    expect(formatDate(null)).toBe("—");
    expect(formatMonth("2026-09")).toBe("sep 26");
    expect(formatMonth("2026-09", "en")).toBe("Sep 26");
    expect(readableDates("Entrega estimada 2026-04-13 en planta")).toBe("Entrega estimada 13 abr 2026 en planta");
  });

  it("calcula día en zona horaria de Bogotá, suma días y genera iniciales", () => {
    expect(dayISO("2026-08-15T03:30:00Z")).toBe("2026-08-14");
    expect(dayISO("2026-08-15T12:00:00Z")).toBe("2026-08-15");
    expect(addDaysISO("2026-02-28", 1)).toBe("2026-03-01");
    expect(initials("Luis Fernando Isaza")).toBe("LF");
  });
});
