import { expect, test, type Page } from "@playwright/test";
import { sesion, unico } from "./ayuda";

// Pedido directo (sin cotización): en Constructores y en el mercado internacional crea su oportunidad desde el
// borrador; en Distribución nacional queda sin oportunidad, como siempre.

test.use({ storageState: sesion("admin") });

const guardar = (page: Page) => page.locator("main").getByRole("button", { name: /^Guardar/ }).click();

async function nuevaCuenta(page: Page, nombre: string, canal: string) {
  await page.goto("/cuentas/nueva");
  await page.getByLabel(/Nombre de la cuenta/).fill(nombre);
  await page.locator("#f-industry").selectOption({ label: canal });
  await guardar(page);
  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);
  return page.url().split("/cuentas/")[1].split(/[?#]/)[0];
}

async function pedidoDirecto(page: Page, cuenta: string, nombre: string) {
  await page.goto(`/pedidos/nuevo?account=${cuenta}`);
  await expect(page.getByText("si la dejas vacía se crea una oportunidad con el nombre del pedido", { exact: false })).toBeVisible();
  await page.getByLabel(/Nombre del pedido/).fill(nombre);
  await page.locator("#f-order_source").selectOption("Llamada");
  await page.locator("#f-delivery_city").fill("Medellín");
  if (await page.locator("#f-shipping_address").count()) await page.locator("#f-shipping_address").fill("Obra de prueba, Cl 10 # 20-30");
  if (await page.locator("#f-project_segment").count()) await page.locator("#f-project_segment").selectOption({ index: 1 });
  await guardar(page);
  await expect(page).toHaveURL(/\/pedidos\/[0-9a-f-]{36}/);
  // La oportunidad del pedido se ve en «Detalles».
  await page.getByRole("tab", { name: "Detalles" }).click();
}

test("Constructores: el pedido directo nace con su oportunidad abierta", async ({ page }) => {
  const cuenta = await nuevaCuenta(page, unico("Constructora Pedido Directo"), "Canal Constructores");
  const nombre = unico("Pedido de obra");
  await pedidoDirecto(page, cuenta, nombre);
  // La ficha del pedido enlaza la oportunidad que se creó con su nombre.
  const enlace = page.locator("main").getByRole("link", { name: new RegExp(nombre, "i") }).first();
  await expect(enlace).toBeVisible();
  await enlace.click();
  await expect(page).toHaveURL(/\/oportunidades\/[0-9a-f-]{36}/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(new RegExp(nombre, "i"));
});

test("Distribución nacional: el pedido directo sigue sin oportunidad", async ({ page }) => {
  const cuenta = await nuevaCuenta(page, unico("Distribuidora Pedido Directo"), "Canal Distribución");
  const nombre = unico("Pedido de reposición");
  await pedidoDirecto(page, cuenta, nombre);
  await expect(page.locator("main").getByRole("link", { name: new RegExp(nombre, "i") })).toHaveCount(0);
});
