import { expect, test, type Page } from "@playwright/test";
import { sesion, unico } from "./ayuda";

test.use({ storageState: sesion("admin") });

const guardar = (page: Page) => page.locator("main").getByRole("button", { name: /^Guardar/ }).click();

async function cuentaInternacional(page: Page) {
  const nombre = unico("Distribuidora Miami");
  await page.goto("/cuentas/nueva");
  await page.getByLabel(/Nombre de la cuenta/).fill(nombre);
  await expect(async () => {
    await page.locator("#f-market").selectOption({ label: "Internacional" });
    await page.locator("#f-industry").selectOption({ label: "Canal Distribución" });
    await expect(page.locator("#f-market")).toHaveValue("Internacional", { timeout: 1000 });
  }).toPass();
  await guardar(page);
  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);
  return { id: page.url().split("/cuentas/")[1].split(/[?#]/)[0], nombre };
}

test("una oportunidad de una cuenta del exterior se registra en USD y se convierte a pesos con la TRM", async ({ page }) => {
  const cuenta = await cuentaInternacional(page);

  // Desde la cuenta: el formulario pide el valor en USD y no en pesos.
  await page.goto(`/oportunidades/nueva?account=${cuenta.id}`);
  await expect(page.getByLabel("Valor en USD")).toBeVisible();
  await expect(page.getByLabel("Valor", { exact: true })).toHaveCount(0);
  await page.getByLabel("Valor en USD").fill("1,000");
  await guardar(page);
  await expect(page).toHaveURL(/\/oportunidades\/[0-9a-f-]{36}/);
  await page.getByRole("tab", { name: "Detalles" }).click();
  await expect(page.getByText("$1,000 USD").first()).toBeVisible();
  await expect(page.getByText("$4,000,000").first()).toBeVisible();

  // Al elegir la cuenta en el formulario, el valor cambia de pesos a USD.
  await page.goto("/oportunidades/nueva");
  await expect(page.getByLabel("Valor", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Valor en USD")).toHaveCount(0);
  await expect(async () => {
    await page.getByLabel("Cuenta", { exact: true }).fill(cuenta.nombre.split(" ").slice(0, 2).join(" "));
    await page.getByRole("option", { name: new RegExp(cuenta.nombre.split(" ")[1], "i") }).first().click({ timeout: 2000 });
  }).toPass();
  await expect(page.getByLabel("Valor en USD")).toBeVisible();
  await expect(page.getByLabel("Valor", { exact: true })).toHaveCount(0);
});

test("la dirección elige país, departamento y ciudad de las listas; fuera de Colombia es texto libre", async ({ page }) => {
  await page.goto("/cuentas/nueva");
  const pais = page.locator("#f-billing_country");
  const dpto = page.locator("#f-billing_state");
  const ciudad = page.locator("#f-billing_city");
  await page.getByLabel(/Nombre de la cuenta/).fill(unico("Ferretería Lugares"));
  await page.locator("#f-industry").selectOption({ label: "Canal Distribución" });
  await expect(pais).toHaveValue("Colombia");
  await expect(ciudad).toBeDisabled();
  await expect(async () => {
    await dpto.selectOption({ label: "Antioquia" });
    await expect(ciudad).toBeEnabled({ timeout: 1000 });
  }).toPass();
  await expect(ciudad.locator("option", { hasText: "Medellín" })).toHaveCount(1);
  await expect(ciudad.locator("option", { hasText: "Cali" })).toHaveCount(0);
  // Están los 33 departamentos, también los últimos de la lista: la API corta en 1000 filas y son 1.122 municipios.
  await expect(dpto.locator("option")).toHaveCount(34);
  for (const [departamento, capital] of [["Tolima", "Ibagué"], ["Valle del Cauca", "Cali"], ["Sucre", "Sincelejo"], ["Vichada", "Puerto Carreño"]]) {
    await dpto.selectOption({ label: departamento });
    await expect(ciudad.locator("option", { hasText: new RegExp(`^${capital}$`) })).toHaveCount(1);
  }
  await dpto.selectOption({ label: "Antioquia" });
  await ciudad.selectOption({ label: "Medellín" });

  // En otro país, departamento y ciudad se escriben.
  await page.locator("#f-shipping_country").selectOption({ label: "Panamá" });
  await expect(page.locator("#f-shipping_state")).toHaveJSProperty("tagName", "INPUT");
  await page.locator("#f-shipping_city").fill("Ciudad de Panamá");

  await guardar(page);
  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);
  await page.getByRole("tab", { name: "Detalles" }).click();
  await expect(page.getByText("Medellín").first()).toBeVisible();
  await expect(page.getByText("Antioquia").first()).toBeVisible();
  await expect(page.getByText("Ciudad de Panamá").first()).toBeVisible();
});

test("Configuración → Monedas muestra la TRM vigente y permite registrarla a mano", async ({ page }) => {
  await page.goto("/configuracion/monedas");
  await expect(page.getByTestId("trm-vigente")).toHaveText(/\$\d/);
  await page.getByLabel("TRM (pesos por dólar)").fill("4,000");
  await page.getByRole("button", { name: "Guardar TRM" }).click();
  await expect(page.getByText("TRM guardada").first()).toBeVisible();
  await expect(page.getByRole("cell", { name: "Manual" }).first()).toBeVisible();
});

// Exportación: la cuenta guarda lo acordado con el cliente (Incoterm, transporte, puertos); el pedido lo propone, el
// comercial lo puede cambiar, y sale impreso con la nota del término FOB. En el mercado nacional no se pide.
test("un pedido del exterior propone los datos de exportación de la cuenta, se pueden cambiar y salen impresos", async ({ page }) => {
  const nombre = unico("Importadora Kingston");
  // El mercado Internacional necesita una lista de precios por canal: la del Canal B2C para esta prueba.
  await page.goto("/productos/listas");
  await page.locator("#pb-name").fill(unico("B2C Internacional"));
  await page.locator("#pb-kind").selectOption({ label: "Canal B2C" });
  await page.locator("#pb-market").selectOption("Internacional");
  await page.getByRole("button", { name: "Crear lista" }).click();
  await expect(page.locator('input[value^="B2C Internacional"]').first()).toBeVisible();
  await page.goto("/cuentas/nueva");
  await page.getByLabel(/Nombre de la cuenta/).fill(nombre);
  // Una cuenta nacional no muestra la sección de exportación; aparece al elegir el mercado Internacional.
  await expect(page.locator("#f-incoterm")).toHaveCount(0);
  await expect(async () => {
    await page.locator("#f-market").selectOption({ label: "Internacional" });
    await page.locator("#f-industry").selectOption({ label: "Canal B2C" });
    await expect(page.locator("#f-market")).toHaveValue("Internacional", { timeout: 1000 });
  }).toPass();
  await page.locator("#f-incoterm").selectOption("FOB");
  await page.locator("#f-transport_type").selectOption("Marítimo");
  await page.locator("#f-port_of_loading").selectOption("Cartagena");
  await page.locator("#f-destination_port").fill("Kingston");
  await guardar(page);
  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);
  const cuenta = page.url().split("/cuentas/")[1].split(/[?#]/)[0];

  // El pedido nuevo trae lo de la cuenta y lo habitual en flete y seguro.
  await page.goto(`/pedidos/nuevo?account=${cuenta}`);
  await expect(page.locator("#f-incoterm")).toHaveValue("FOB");
  await expect(page.locator("#f-transport_type")).toHaveValue("Marítimo");
  await expect(page.locator("#f-port_of_loading")).toHaveValue("Cartagena");
  await expect(page.locator("#f-destination_port")).toHaveValue("Kingston");
  await expect(page.locator("#f-freight_terms")).toHaveValue("Al cobro");
  await expect(page.locator("#f-insurance_terms")).toHaveValue("Por el comprador");
  // Lo de la entrega nacional (tipo de entrega, acceso, piso, servicio de subida) no se pide en una exportación.
  for (const campo of ["delivery_type", "delivery_access", "delivery_floor"]) await expect(page.locator(`#f-${campo}`)).toHaveCount(0);
  await expect(page.getByLabel("Servicio de subida")).toHaveCount(0);
  // Sin puerto de embarque no se guarda un pedido marítimo… (la cuenta lo tiene: se quita el de la cuenta para probarlo en el pedido)
  await page.locator("#f-port_of_loading").selectOption("Buenaventura");
  await page.locator("#f-freight_terms").fill("Prepagado hasta puerto");
  await page.locator("#f-shipping_address").fill("Port Royal Street 12");
  await page.locator("#f-delivery_city").fill("Kingston");
  await page.locator("#f-order_source").selectOption("Orden de compra");
  await guardar(page);
  await expect(page).toHaveURL(/\/pedidos\/[0-9a-f-]{36}/);
  const pedido = page.url().split("/pedidos/")[1].split(/[?#]/)[0];

  // Impreso: los datos de exportación del pedido (con lo cambiado) y la nota del término FOB.
  await page.goto(`/imprimir/pedido/${pedido}`);
  const hoja = page.locator("body");
  await expect(hoja).toContainText("Incoterm: FOB");
  await expect(hoja).toContainText("Tipo de transporte: Marítimo");
  await expect(hoja).toContainText("Puerto de embarque: Buenaventura");
  await expect(hoja).toContainText("Puerto destino: Kingston");
  await expect(hoja).toContainText("Flete: Prepagado hasta puerto");
  await expect(hoja).toContainText("Seguro: Por el comprador");
  await expect(hoja).toContainText("Término FOB: La naviera o agente de carga será seleccionado por el cliente");
  await expect(hoja).not.toContainText("Servicio de subida");
  // La cuenta conserva su acuerdo.
  await page.goto(`/cuentas/${cuenta}/editar`);
  await expect(page.locator("#f-port_of_loading")).toHaveValue("Cartagena");

  // La cotización pide Incoterm y tipo de transporte al elegir una cuenta del exterior; los puertos, no.
  await page.goto("/cotizaciones/nueva");
  await expect(page.locator("#f-incoterm")).toHaveCount(0);
  await expect(async () => {
    await page.getByLabel(/^Cuenta/).first().fill(nombre.split(" ").slice(0, 2).join(" "));
    await page.getByRole("option", { name: new RegExp(nombre.split(" ")[1], "i") }).first().click({ timeout: 2000 });
  }).toPass();
  await expect(page.locator("#f-incoterm")).toHaveValue("FOB");
  await expect(page.locator("#f-transport_type")).toHaveValue("Marítimo");
  await expect(page.locator("#f-port_of_loading")).toHaveCount(0);

  // Mercado nacional: el pedido no pide nada de exportación.
  await page.goto("/pedidos/nuevo");
  await expect(page.locator("#f-incoterm")).toHaveCount(0);
  await expect(page.locator("#f-transport_type")).toHaveCount(0);
  await expect(page.locator("#f-freight_terms")).toHaveCount(0);
  await expect(page.locator("#f-delivery_type")).toBeVisible();
  await expect(page.getByLabel("Servicio de subida")).toBeVisible();
});
