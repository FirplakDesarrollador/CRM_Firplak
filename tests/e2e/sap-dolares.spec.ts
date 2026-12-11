import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { accountTotals, docAmounts, formatUsd, invoiceStatus } from "../../src/lib/sap/account-money";
import type { SapCustomerSummary, SapDocument } from "../../src/lib/sap/types";
import { sesion } from "./ayuda";

// Un cliente que SAP maneja en dólares se ve en dólares en la pestaña SAP de su cuenta: documentos, cartera y cupo.
const doc = (over: Partial<SapDocument>): SapDocument => ({ DocEntry: 1, DocNum: 1, DocDate: "2026-01-10", DocDueDate: "2026-02-10", DocTotal: 0, DocumentStatus: "bost_Open", ...over });

test("las cifras de un cliente en dólares salen de sus documentos en USD; las de uno nacional, de los saldos de SAP en pesos", () => {
  const usd = (n: number, fc: Partial<SapDocument>) => doc({ DocEntry: n, DocNum: n, DocCurrency: "USD", DocTotal: 4000 * (fc.DocTotalFc ?? 0), VatSumFc: 0, ...fc });
  const exterior: SapCustomerSummary = {
    partner: { CardCode: "X1", CardName: "EXTERIOR DEMO", Currency: "USD", CurrentAccountBalance: 292_000_000, OpenOrdersBalance: 80_000_000, OpenDeliveryNotesBalance: 0, CreditLimit: 150_000 },
    // El pedido tiene una parte ya entregada: cuenta su saldo abierto, no su total.
    orders: [usd(10, { DocTotalFc: 20_000, OpenFc: 12_500 })],
    deliveries: [usd(20, { DocTotalFc: 7_500.25 })],
    invoices: [
      usd(30, { DocTotalFc: 48_250.5, PaidToDateFC: 0, DocDueDate: "2026-02-01" }),
      usd(31, { DocTotalFc: 30_000, PaidToDateFC: 5_250.5, DocDueDate: "2026-06-01" }),
      usd(32, { DocTotalFc: 12_000, PaidToDateFC: 12_000, DocumentStatus: "bost_Close" }),
      // Un documento en pesos de un cliente en dólares no se mezcla con las cifras en USD.
      doc({ DocEntry: 33, DocNum: 33, DocCurrency: "$", DocTotal: 1_000_000, PaidToDate: 0 }),
    ],
  };
  const t = accountTotals(exterior, "2026-03-01");
  expect(t.currency).toBe("USD");
  expect(t.balance).toBeCloseTo(48_250.5 + 24_749.5, 2);
  expect(t.overdue).toBeCloseTo(48_250.5, 2);
  expect(t.open).toBeCloseTo(12_500 + 7_500.25, 2);
  expect(t.limit).toBe(150_000);
  expect(t.available).toBeCloseTo(150_000 - 73_000 - 20_000.25, 2);
  expect(t.skipped).toBe(1);
  expect(docAmounts(exterior.invoices[3], "USD")).toBeNull();
  expect(invoiceStatus(exterior.invoices[1], "2026-03-01", "USD")).toEqual({ pending: 24_749.5, open: true, overdue: false });
  expect(formatUsd(71_175.93)).toBe("USD 71,175.93");
  expect(formatUsd(-5)).toBe("−USD 5.00");

  // Nacional (sin moneda o en pesos): como siempre, los saldos del socio de negocio.
  const nacional: SapCustomerSummary = {
    partner: { CardCode: "N1", CardName: "NACIONAL DEMO", CurrentAccountBalance: 186_400_000, OpenOrdersBalance: 245_000_000, OpenDeliveryNotesBalance: 38_000_000, CreditLimit: 600_000_000 },
    orders: [], deliveries: [], invoices: [doc({ DocTotal: 92_000_000, PaidToDate: 0, DocDueDate: "2026-02-01" })],
  };
  const n = accountTotals(nacional, "2026-03-01");
  expect(n).toMatchObject({ currency: "COP", balance: 186_400_000, overdue: 92_000_000, open: 283_000_000, available: 600_000_000 - 186_400_000 - 283_000_000 });
});

const correrAgente = () => {
  const cfg = JSON.parse(readFileSync("test-results/agente-sap-demo.json", "utf8"));
  return execFileSync(process.execPath, ["agente-sap/agente.mjs", "correr", "--ahora"], {
    encoding: "utf8",
    env: { ...process.env, AGENTE_SAP_CONFIG: "test-results/agente-sap-demo.json", AGENTE_SAP_PASSWORD: cfg.demoSapPassword, AGENTE_CRM_PASSWORD: cfg.demoCrmPassword },
  });
};
async function elegirOrigen(page: Page, origen: RegExp) {
  await page.goto("/configuracion/sap");
  await page.getByRole("radio", { name: origen }).check();
  await page.getByRole("button", { name: "Guardar origen" }).click();
  await expect(page.getByText("Preferencias guardadas")).toBeVisible();
}
/** Pone (o quita) el Código SAP de la cuenta de la demo que hace de cliente del exterior. */
async function codigoSap(page: Page, codigo: string) {
  await page.goto("/cuentas?q=Costa%20Acabados");
  await page.getByRole("link", { name: "Distribuidora Costa Acabados" }).first().click();
  await page.getByRole("link", { name: "Editar" }).first().click();
  await page.locator("#f-sap_card_code").fill(codigo);
  await page.getByRole("button", { name: "Guardar cuenta" }).click();
  await expect(page.getByRole("tab", { name: "SAP" })).toBeVisible();
}

test.describe("SAP en dólares", () => {
  test.use({ storageState: sesion("admin") });

  test("la pestaña SAP de un cliente del exterior muestra cartera, cupo y documentos en USD", async ({ page }) => {
    try {
      await codigoSap(page, "C20009");
      await page.getByRole("tab", { name: "SAP" }).click();
      const sap = page.locator("section", { has: page.getByRole("heading", { name: /SAP Business One/ }) }).first();
      await expect(sap.getByTestId("sap-en-dolares")).toBeVisible();
      // Cartera: 48.250,50 de la factura vencida más 24.749,50 pendientes de la otra. Cupo: 150.000 dólares.
      const cifra = (rotulo: string) => sap.getByText(rotulo, { exact: true }).locator("xpath=following-sibling::p");
      await expect(cifra("Saldo de cartera")).toHaveText("USD 73,000.00");
      await expect(cifra("Cartera vencida")).toHaveText("USD 48,250.50");
      await expect(cifra("Cupo de crédito")).toHaveText("USD 150,000.00");
      await expect(cifra("Cupo disponible")).toHaveText("USD 77,000.00");
      await expect(sap.getByText(/superó su cupo/)).toHaveCount(0);
      // Las facturas, en dólares: total y pendiente.
      const fila = sap.getByRole("row").filter({ hasText: "88044" });
      await expect(fila).toContainText("USD 30,000.00");
      await expect(fila).toContainText("USD 24,749.50");
      await expect(sap).not.toContainText("$193,002,000");

      // Con la copia del agente llegan además las líneas, en la moneda del documento.
      await elegirOrigen(page, /Copia del agente/);
      expect(correrAgente()).toMatch(/0 errores/);
      await page.goto("/cuentas?q=Costa%20Acabados");
      await page.getByRole("link", { name: "Distribuidora Costa Acabados" }).first().click();
      await page.getByRole("tab", { name: "SAP" }).click();
      await expect(cifra("Saldo de cartera")).toHaveText("USD 73,000.00");
      await page.getByRole("button", { name: "88010" }).click();
      const lineas = page.getByRole("dialog");
      await expect(lineas.getByTestId("total-lineas")).toHaveText("USD 48,250.50");
      await expect(lineas).toContainText("USD 2,895.03");

      // Un cliente nacional sigue en pesos.
      await page.goto("/cuentas?q=Casa%20Viva");
      await page.getByRole("link", { name: "Almacenes Casa Viva" }).first().click();
      await page.getByRole("tab", { name: "SAP" }).click();
      await expect(page.getByTestId("sap-en-dolares")).toHaveCount(0);
      await expect(page.getByText("Saldo de cartera").locator("xpath=following-sibling::p")).toHaveText("$186,400,000");
      // Cada documento dice su tipo de pedido y su persona de contacto (en constructores, el proyecto).
      const entrega = page.getByRole("row").filter({ hasText: "52301" });
      await expect(entrega.getByTestId("doc-tipo")).toHaveText("Reposición");
      await expect(entrega.getByTestId("doc-contacto")).toHaveText("COMPRAS CASA VIVA");
      await expect(page.getByRole("row").filter({ hasText: "41210" }).getByTestId("doc-tipo")).toHaveText("Normal");
      await expect(page.getByRole("row").filter({ hasText: "87240" }).getByTestId("doc-contacto")).toHaveText("COMPRAS CASA VIVA");
    } finally {
      await elegirOrigen(page, /Consulta en vivo/).catch(() => {});
      await codigoSap(page, "").catch(() => {});
    }
  });
});
