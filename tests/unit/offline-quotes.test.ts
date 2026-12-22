import { describe, expect, it } from "vitest";
import {
  lineTotal,
  netUnitPrice,
  provisionalNumber,
  quoteTotals,
  taxRateFor,
} from "@/lib/offline/quotes";

describe("offline/quotes.ts — cálculo exacto de líneas y totales de cotización", () => {
  it("aplica IVA 19% en COP y 0% en exportación (USD u otra moneda)", () => {
    expect(taxRateFor("COP")).toBe(19);
    expect(taxRateFor("USD")).toBe(0);
    expect(taxRateFor("EUR")).toBe(0);
  });

  it("calcula el total de línea en centavos sin errores de punto flotante", () => {
    expect(lineTotal({ quantity: 3, unit_price: 100000, discount: 10 })).toBe(270000);
    expect(lineTotal({ quantity: 2.5, unit_price: 199.99, discount: 12.5 })).toBe(437.48);
    expect(lineTotal({ quantity: 1, unit_price: 50000, discount: 0 })).toBe(50000);
  });

  it("calcula precio unitario neto acotando descuentos entre 0 y 100", () => {
    expect(netUnitPrice(1000, 15)).toBe(850);
    expect(netUnitPrice(1000, -10)).toBe(1000);
    expect(netUnitPrice(1000, 150)).toBe(0);
  });

  it("calcula subtotal, descuento, neto, IVA y total en COP", () => {
    const totals = quoteTotals(
      [
        { quantity: 2, unit_price: 100000, discount: 10 },
        { quantity: 1, unit_price: 50000, discount: 0 },
      ],
      "COP",
    );
    expect(totals).toEqual({
      subtotal: 250000,
      discount: 20000,
      net: 230000,
      taxRate: 19,
      tax: 43700,
      total: 273700,
    });
  });

  it("calcula totales en USD sin IVA y maneja lista vacía", () => {
    expect(quoteTotals([{ quantity: 4, unit_price: 250.5, discount: 5 }], "USD")).toEqual({
      subtotal: 1002,
      discount: 50.1,
      net: 951.9,
      taxRate: 0,
      tax: 0,
      total: 951.9,
    });

    expect(quoteTotals([], "COP")).toEqual({
      subtotal: 0,
      discount: 0,
      net: 0,
      taxRate: 19,
      tax: 0,
      total: 0,
    });
  });

  it("genera número provisional determinístico a partir del UUID", () => {
    expect(provisionalNumber("a1b2c3d4-e5f6-7890-abcd-ef1234567890")).toBe("PROV-A1B2C3");
  });
});
