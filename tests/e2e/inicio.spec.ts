import { expect, test, type Page } from "@playwright/test";
import { sesion } from "./ayuda";

test.use({ storageState: sesion("admin") });

// Inicio: la meta del mes con su ritmo día a día. Manda la meta de ventas facturadas (SAP); si solo hay meta de
// ventas ganadas, se ve con su medidor, sin gráfica.
const hoy = new Date();
const mes = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, "0")}-01`;
const CAMPO = "Compañía (total) · Ventas facturadas (SAP) (COP)";

async function metaFacturada(page: Page, valor: string) {
  await page.goto(`/metas?tipo=month&inicio=${mes}`);
  await page.locator("summary", { hasText: "Definir metas del periodo" }).click();
  await page.getByRole("textbox", { name: CAMPO }).fill(valor);
  await page.getByRole("button", { name: "Guardar metas" }).click();
  await expect(page.getByRole("status").filter({ hasText: "guardada" })).toBeVisible();
}

test("Inicio muestra la meta del mes con su ritmo día a día y el cierre proyectado", async ({ page }) => {
  await page.goto("/inicio");
  await expect(page.getByRole("heading", { level: 1, name: "Inicio" })).toBeVisible();
  const panel = page.getByTestId("meta-ritmo");
  // Sin meta de facturación: la de ventas ganadas, con su medidor.
  await expect(panel).toContainText("Ventas ganadas");
  await expect(panel.getByRole("meter")).toBeVisible();
  await expect(page.locator(".inicio-cifras > *")).toHaveCount(4);

  await metaFacturada(page, "1500000000");
  try {
    await page.goto("/inicio");
    await expect(panel.getByRole("heading", { name: "Ritmo de la meta, día a día" })).toBeVisible();
    await expect(panel).toContainText(/Meta de la compañía/i);
    await expect(panel.getByTestId("meta-ritmo-cifra")).toHaveText(/^[\d.,]+%$/);
    await expect(panel).toContainText(/de \$1,500 M facturados/);
    // «Facturado en el mes» y lo facturado de la tarjeta de meta salen del mismo corte (el archivo de ventas, hasta
    // el día anterior): son la misma cifra. Lo que el pronóstico trae de más cuenta solo en el cierre.
    const cifra = page.locator(".inicio-cifras > *").filter({ hasText: "Facturado en el mes" });
    // Solo se compara con ventas de SAP cargadas; sin ellas esa cifra muestra las ventas ganadas del CRM.
    if (await cifra.count()) {
      const millones = (texto: string) => Number(texto.replace(/[^\d.,-]/g, "").replace(/,/g, ""));
      const enCifra = millones((await cifra.innerText()).split("\n").find((l) => /\d/.test(l)) ?? "");
      const enMeta = millones(((await panel.innerText()).match(/(\$[\d.,]+\s*M?) de \$1,500 M facturados/) ?? [])[1] ?? "");
      expect(Math.abs(enCifra - enMeta)).toBeLessThanOrEqual(0.11);
    }
    // La gráfica: lo facturado, el ritmo esperado y la línea de la meta; cada día responde con su lectura.
    const grafica = panel.getByRole("img", { name: "Facturado acumulado del mes contra el ritmo que pide la meta" });
    await expect(grafica).toBeVisible();
    await expect(grafica.locator(".facturado")).toHaveCount(1);
    await expect(grafica.locator(".esperado")).toHaveCount(1);
    await expect(grafica.locator(".meta")).toHaveCount(1);
    await expect(grafica.locator(".dia").first().locator("title")).toHaveText(/Facturado \$.+ · Esperado \$/);
    // Hasta el último día del mes hay proyección, y su cifra lleva a Pronóstico.
    const ultimo = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0).getDate();
    if (hoy.getDate() < ultimo) {
      await panel.getByTestId("meta-ritmo-cierre").click();
      await expect(page).toHaveURL(/\/pronostico\?tipo=month/);
    }
  } finally {
    // La meta de facturación cambia lo que mide Indicadores: se quita para no tocar las demás pruebas.
    await metaFacturada(page, "");
  }
  await page.goto("/inicio");
  await expect(panel).toContainText("Ventas ganadas");
});

test("en el celular la gráfica del ritmo cabe sin desbordar la pantalla", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await metaFacturada(page, "1500000000");
  try {
    await page.goto("/inicio");
    const grafica = page.getByTestId("meta-ritmo").getByRole("img");
    await expect(grafica).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  } finally {
    await metaFacturada(page, "");
  }
});
