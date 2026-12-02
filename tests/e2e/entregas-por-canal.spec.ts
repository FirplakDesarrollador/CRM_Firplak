import { expect, test, type Page } from "@playwright/test";
import { sesion, unico } from "./ayuda";

// Direcciones de entrega según el canal y pedido directo:
// - Canal Distribución: la cuenta tiene puntos de entrega (tiendas, salas, CEDI) y el pedido o la cotización elige uno.
// - Canal Constructores: la dirección de la obra vive en la oportunidad y la comparten sus cotizaciones.
// - «Hacer pedido» desde la selección de productos crea el pedido sin cotización ni oportunidad.

test.use({ storageState: sesion("admin") });

async function buscarYElegir(page: Page, campo: string | RegExp, texto: string) {
  const entrada = page.getByLabel(campo);
  await entrada.fill(texto);
  await page.getByRole("option", { name: new RegExp(texto, "i") }).first().click();
}
const guardar = (page: Page) => page.locator("main").getByRole("button", { name: /^Guardar/ }).click();

async function nuevaCuenta(page: Page, nombre: string, canal: string) {
  await page.goto("/cuentas/nueva");
  await page.getByLabel(/Nombre de la cuenta/).fill(nombre);
  await page.locator("#f-industry").selectOption({ label: canal });
  await guardar(page);
  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);
  return page.url().split("/cuentas/")[1].split(/[?#]/)[0];
}

test("Distribución: la cuenta tiene puntos de entrega y el pedido directo elige a cuál va", async ({ page }) => {
  const cuenta = await nuevaCuenta(page, unico("Distribuidora Salas"), "Canal Distribución");

  // En la cuenta se agregan la sala y el CEDI; el primero queda como predeterminado.
  await page.goto(`/cuentas/${cuenta}?tab=entregas`);
  await expect(page.getByText("Esta cuenta aún no tiene puntos de entrega")).toBeVisible();
  const agregar = async (nombre: string, direccion: string, ciudad: string) => {
    await page.locator("#dp-new-name").fill(nombre);
    await page.locator("#dp-new-address").fill(direccion);
    await page.locator("#dp-new-city").fill(ciudad);
    await page.getByRole("button", { name: "Agregar", exact: true }).click();
    await expect(page.getByTestId("punto-entrega").filter({ hasText: nombre })).toBeVisible();
  };
  await agregar("Sala Norte", "Av 6N # 23-45", "Cali");
  await page.getByText("Agregar punto de entrega").click();
  await agregar("CEDI Yumbo", "Km 3 vía Yumbo", "Yumbo");
  await expect(page.getByTestId("punto-entrega")).toHaveCount(2);
  await expect(page.getByTestId("punto-entrega").filter({ hasText: "Sala Norte" })).toContainText("Predeterminado");

  // Pedido directo, sin cotización: propone el punto predeterminado y deja elegir otro.
  await page.goto(`/pedidos/nuevo?account=${cuenta}`);
  await expect(page.locator("#f-delivery_point_id option")).toHaveCount(3);
  await expect(page.locator("#f-delivery_city")).toHaveValue("Cali");
  await page.locator("#f-delivery_point_id").selectOption({ label: "CEDI Yumbo · Yumbo" });
  await expect(page.locator("#f-delivery_city")).toHaveValue("Yumbo");
  await expect(page.locator("#f-shipping_address")).toHaveValue("CEDI Yumbo · Km 3 vía Yumbo");

  // «Entrega a cliente final» solo muestra sus campos cuando se marca.
  await expect(page.locator("#f-end_customer_name")).toHaveCount(0);
  await page.getByLabel("Entrega a cliente final").check();
  await expect(page.locator("#f-end_customer_address")).toBeVisible();
  await page.locator("#f-end_customer_name").fill("Constructora del Valle");
  await page.locator("#f-end_customer_address").fill("Calle 5 # 10-20");
  await page.locator("#f-end_customer_city").fill("Palmira");

  // Sin decir cómo se recibió, el pedido directo no se guarda.
  await guardar(page);
  await expect(page.getByText("Revisa los campos marcados.").first()).toBeVisible();
  // Lo elegido sigue en pantalla tras el aviso.
  await expect(page.locator("#f-delivery_city")).toHaveValue("Yumbo");
  await expect(page.locator("#f-delivery_point_id option:checked")).toHaveText("CEDI Yumbo · Yumbo");
  await page.locator("#f-order_source").selectOption("Chat o WhatsApp");
  await guardar(page);
  await expect(page).toHaveURL(/\/pedidos\/[0-9a-f-]{36}/);
  await page.getByRole("tab", { name: "Detalles" }).click();
  const ficha = page.locator("main");
  await expect(ficha).toContainText("CEDI Yumbo");
  await expect(ficha).toContainText("Chat o WhatsApp");
  await expect(ficha).toContainText("Constructora del Valle");
  await expect(ficha).toContainText("Palmira");
});

test("Constructores: la dirección de la obra es de la oportunidad y la comparten sus cotizaciones", async ({ page }) => {
  const cuenta = unico("Constructora Obra");
  await nuevaCuenta(page, cuenta, "Canal Constructores");
  const proyecto = unico("Torre Obra");
  await page.goto("/oportunidades/nueva");
  await page.waitForLoadState("networkidle");
  await page.getByLabel(/Nombre de la oportunidad/).fill(proyecto);
  await buscarYElegir(page, /^Cuenta/, cuenta);
  await page.getByLabel(/Valor/).fill("90000000");
  await page.locator("#f-delivery_address").fill("Cra 43A # 1-50");
  await page.locator("#f-delivery_city").fill("Medellín");
  await guardar(page);
  await expect(page).toHaveURL(/\/oportunidades\/[0-9a-f-]{36}/);
  const oportunidad = page.url().split("/oportunidades/")[1].split(/[?#]/)[0];

  // La cotización que nace de la oportunidad ya trae la obra; al cambiarla ahí, queda en la oportunidad.
  await page.goto(`/cotizaciones/nueva?opportunity=${oportunidad}`);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("#f-shipping_address")).toHaveValue("Cra 43A # 1-50");
  await expect(page.locator("#f-delivery_city")).toHaveValue("Medellín");
  await page.locator("#f-shipping_address").fill("Cra 43A # 1-50, torre 2");
  await page.locator("#f-delivery_city").fill("Envigado");
  await page.locator("#f-project_segment").selectOption("Obras Estrato Medio");
  await guardar(page);
  await expect(page).toHaveURL(/\/cotizaciones\/[0-9a-f-]{36}/);

  await page.goto(`/oportunidades/${oportunidad}/editar`);
  await expect(page.locator("#f-delivery_address")).toHaveValue("Cra 43A # 1-50, torre 2");
  await expect(page.locator("#f-delivery_city")).toHaveValue("Envigado");
});

test("selección de productos: «Hacer pedido» crea el pedido directo con los precios del cliente", async ({ page }) => {
  const fila = (ref: string) => page.getByRole("row").filter({ hasText: ref });
  await page.goto("/productos?q=DEMO-MB-0");
  await fila("DEMO-MB-060").hover();
  await fila("DEMO-MB-060").getByRole("button", { name: /Agregar a la selección/ }).click();
  await fila("DEMO-MB-080").hover();
  await fila("DEMO-MB-080").getByRole("button", { name: /Agregar a la selección/ }).click();
  await expect(page.getByTestId("seleccion-cuenta")).toHaveText("2");
  await page.getByRole("button", { name: /^Selección/ }).click();
  const panel = page.getByRole("dialog", { name: "Productos seleccionados" });
  // Las dos salidas de la selección, con colores distintos.
  await expect(panel.getByRole("link", { name: "Convertir en cotización" })).toBeVisible();
  await panel.getByLabel(/Cantidad de Mueble de baño flotante 60 cm/).fill("3");
  await panel.getByRole("link", { name: "Hacer pedido" }).click();

  await expect(page).toHaveURL(/\/pedidos\/nuevo\?seleccion=1/);
  await page.waitForLoadState("networkidle");
  const aviso = page.getByRole("region", { name: "Productos seleccionados" });
  await expect(aviso).toContainText("× 3");
  await expect(aviso).toContainText("no cuenta en el pronóstico");
  const nombre = unico("Pedido desde selección");
  await page.getByLabel(/Nombre del pedido/).fill(nombre);
  await buscarYElegir(page, /^Cuenta/, "Casa Viva");
  await page.locator("#f-order_source").selectOption("Orden de compra");
  await guardar(page);
  await expect(page).toHaveURL(/\/pedidos\/[0-9a-f-]{36}\?seleccion=2/);
  await expect(page.getByText("Se agregaron 2 productos de tu selección")).toBeVisible();
  const linea = (ref: string) => page.getByRole("listitem").filter({ hasText: ref });
  await expect(linea("DEMO-MB-060").getByLabel("Cantidad")).toHaveValue("3");
  await expect(linea("DEMO-MB-060").getByLabel("Precio unitario")).toHaveValue("960,000");
  // Va directo: sin cotización ni oportunidad, y la selección quedó vacía.
  await page.goto("/productos");
  await expect(page.getByRole("button", { name: /^Selección/ })).toHaveCount(0);
});
