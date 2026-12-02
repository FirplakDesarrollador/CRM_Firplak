import { expect, test, type Page } from "@playwright/test";
import { sesion, unico } from "./ayuda";

// Cambiar el descuento de una cotización ya aprobada no pierde lo escrito: el cambio se guarda, la cotización vuelve
// a Borrador y la pantalla avisa que hay que enviarla otra vez a aprobación.

async function buscarYElegir(page: Page, campo: string | RegExp, texto: string) {
  const entrada = page.getByLabel(campo);
  await entrada.fill(texto);
  await page.getByRole("option", { name: new RegExp(texto, "i") }).first().click();
}
const guardar = (page: Page) => page.locator("main").getByRole("button", { name: /^Guardar/ }).click();
const actual = (page: Page) => page.getByRole("list", { name: "Estado" }).locator('li[aria-current="step"]');

test("ya aprobada, el descuento nuevo se guarda y la cotización vuelve a Borrador", async ({ browser }) => {
  const page = await (await browser.newContext({ storageState: sesion("asesora") })).newPage();
  const gerente = await (await browser.newContext({ storageState: sesion("gerente") })).newPage();

  const cuenta = unico("Distribuidora Reaprobación");
  await page.goto("/cuentas/nueva");
  await page.getByLabel(/Nombre de la cuenta/).fill(cuenta);
  await page.locator("#f-industry").selectOption({ label: "Canal Distribución" });
  await guardar(page);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Distribuidora Reaprobaci/i);

  const nombre = unico("Cotización reaprobada");
  await page.goto("/cotizaciones/nueva");
  await page.waitForLoadState("networkidle");
  await page.getByLabel(/Nombre de la cotización/).fill(nombre);
  await buscarYElegir(page, /^Cuenta/, cuenta);
  await page.locator("#f-delivery_city").fill("Cali");
  await guardar(page);
  await expect(page).toHaveURL(/\/cotizaciones\/[0-9a-f-]{36}/);

  // Con 20 % de descuento requiere aprobación: la asesora la envía y su jefe la aprueba.
  await expect(async () => {
    await page.locator("#ql-product").fill("DEMO-MB-060");
    await page.getByRole("option", { name: /DEMO-MB-060/ }).first().click({ timeout: 2000 });
  }).toPass();
  await page.locator("#ql-disc").fill("20");
  await page.getByRole("button", { name: "Agregar" }).click();
  const fila = page.getByRole("listitem").filter({ hasText: "DEMO-MB-060" });
  await expect(fila.getByLabel("Descuento %")).toHaveValue("20");
  await page.getByRole("button", { name: "Enviar a aprobación" }).click();
  await expect(actual(page)).toContainText("En revisión");

  await gerente.goto(page.url());
  await gerente.getByRole("button", { name: "Aprobar" }).click();
  await gerente.waitForLoadState("networkidle");
  await gerente.reload();
  await expect(actual(gerente)).toContainText("Aprobada");
  await page.reload();
  await expect(actual(page)).toContainText("Aprobada");

  // Ya aprobada, sube el descuento a 54 %: queda guardado y la cotización vuelve a Borrador con su aviso.
  await fila.getByLabel("Descuento %").fill("54");
  await fila.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("El cambio quedó guardado y la cotización volvió a Borrador")).toBeVisible();
  await expect(actual(page)).toContainText("Borrador");
  await expect(fila.getByLabel("Descuento %")).toHaveValue("54");
  await page.reload();
  await expect(page.getByRole("listitem").filter({ hasText: "DEMO-MB-060" }).getByLabel("Descuento %")).toHaveValue("54");
  await expect(page.getByRole("button", { name: "Enviar a aprobación" })).toBeVisible();

  await page.context().close();
  await gerente.context().close();
});
