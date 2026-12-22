import { expect, test, type Page } from "@playwright/test";
import { sesion, unico } from "./ayuda";

// Tiendas del cliente en las visitas (Canal Distribución): los puntos de la cuenta son sus tiendas o puntos de venta,
// la visita dice a cuál fue (o que fue a otro lugar) y la cuenta muestra la última visita de cada punto.

test.use({ storageState: sesion("admin") });

const guardar = (page: Page) => page.locator("main").getByRole("button", { name: /^Guardar/ }).click();

test("Distribución: la visita elige la tienda visitada y la cuenta muestra las visitas por punto", async ({ page }) => {
  const nombre = unico("Distribuidora Tiendas");
  await page.goto("/cuentas/nueva");
  await page.getByLabel(/Nombre de la cuenta/).fill(nombre);
  await page.locator("#f-industry").selectOption({ label: "Canal Distribución" });
  await guardar(page);
  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);
  const cuenta = page.url().split("/cuentas/")[1].split(/[?#]/)[0];

  // Sin puntos creados, la visita no pide tienda.
  await page.getByRole("tab", { name: "Visita" }).click();
  await expect(page.getByRole("button", { name: "Registrar visita" })).toBeVisible();
  await expect(page.locator("#act-visit-point")).toHaveCount(0);

  // Se crean una tienda y un CEDI.
  await page.goto(`/cuentas/${cuenta}?tab=entregas`);
  await expect(page.getByRole("heading", { name: /Tiendas y puntos de entrega/ })).toBeVisible();
  const agregar = async (punto: string, tipo: string, ciudad: string) => {
    await page.locator("#dp-new-name").fill(punto);
    await page.locator("#dp-new-type").selectOption({ label: tipo });
    await page.locator("#dp-new-address").fill("Calle 10 # 20-30");
    await page.locator("#dp-new-city").fill(ciudad);
    await page.getByRole("button", { name: "Agregar", exact: true }).click();
    await expect(page.getByTestId("punto-entrega").filter({ hasText: punto })).toContainText(tipo);
  };
  await agregar("Tienda Chipichape", "Tienda", "Cali");
  await page.getByText("Agregar punto de entrega").click();
  await agregar("Bodega Acopi", "CEDI", "Yumbo");
  await expect(page.getByTestId("punto-visitas")).toHaveText(["Sin visitas registradas", "Sin visitas registradas"]);

  // Ahora la visita exige decir a cuál punto fue.
  await page.goto(`/cuentas/${cuenta}`);
  await page.getByRole("tab", { name: "Visita" }).click();
  const punto = page.locator("#act-visit-point");
  await expect(punto.locator("option")).toHaveText(["— Elige la tienda o el punto —", "Bodega Acopi · Yumbo", "Tienda Chipichape · Cali", "Otro lugar (no es un punto de la cuenta)"]);
  await page.getByRole("button", { name: "Registrar visita" }).click();
  expect(await punto.evaluate((el: HTMLSelectElement) => el.validity.valueMissing)).toBe(true);
  await punto.selectOption({ label: "Tienda Chipichape · Cali" });
  await page.getByRole("button", { name: "Registrar visita" }).click();
  await expect(page.locator("#actividad").getByText("Tienda Chipichape", { exact: true })).toBeVisible();

  // La cuenta muestra la visita en esa tienda y ninguna en la otra.
  await page.goto(`/cuentas/${cuenta}?tab=entregas`);
  await expect(page.getByTestId("punto-entrega").filter({ hasText: "Tienda Chipichape" }).getByTestId("punto-visitas")).toContainText(/Última visita: .+ · 1 visita$/);
  await expect(page.getByTestId("punto-entrega").filter({ hasText: "Bodega Acopi" }).getByTestId("punto-visitas")).toHaveText("Sin visitas registradas");

  // Formulario completo de actividad: al elegir la cuenta aparece la lista, con la salida «Otro lugar».
  await page.goto("/actividades/nueva?tipo=visit");
  await expect(page.locator("#f-delivery_point_id")).toHaveCount(0);
  await page.getByLabel("Cuenta", { exact: true }).fill(nombre);
  await page.getByRole("option", { name: new RegExp(nombre, "i") }).first().click();
  await expect(page.locator("#f-delivery_point_id option")).toHaveCount(4);
  await guardar(page);
  await expect(page).toHaveURL(/\/actividades\/nueva/);
  await page.locator("#f-delivery_point_id").selectOption({ label: "Otro lugar (no es un punto de la cuenta)" });
  await guardar(page);
  await expect(page).toHaveURL(/\/actividades\/[0-9a-f-]{36}/);
});
