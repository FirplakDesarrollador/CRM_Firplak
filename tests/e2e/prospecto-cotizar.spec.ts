import { expect, test, type Page } from "@playwright/test";
import { sesion } from "./ayuda";

// A un prospecto se le cotiza sin dar vueltas: desde su ficha («Cotizar») o buscándolo en la cuenta de la cotización.
// En los dos caminos se confirma la cuenta (nace como Prospecto, no como Cliente) y la cotización abre con la cuenta
// y el contacto puestos. Lo hace un asesor, que no puede crear clientes.
test.use({ storageState: sesion("asesora") });

// Con número y no con letras: los nombres se guardan en nombre propio y cambiarían las mayúsculas.
const unico = (base: string) => `${base} ${Date.now()}`;
const guardar = (page: Page) => page.locator("main").getByRole("button", { name: /^Guardar/ }).click();

async function prospecto(page: Page, apellido: string, empresa: string) {
  await page.goto("/prospectos/nuevo");
  await page.locator("#f-first_name").fill("Sofía");
  await page.locator("#f-last_name").fill(apellido);
  await page.locator("#f-company").fill(empresa);
  await page.locator("#f-industry").selectOption({ label: "Canal Distribución" });
  await guardar(page);
  await expect(page).toHaveURL(/\/prospectos\/[0-9a-f-]{36}/);
  return page.url().split("/prospectos/")[1].split(/[?#]/)[0];
}

test("desde la ficha del prospecto: «Cotizar» crea la cuenta Prospecto y abre la cotización con cuenta y contacto", async ({ page }) => {
  const empresa = unico("Baños del Norte");
  const apellido = unico("Cárdenas");
  const id = await prospecto(page, apellido, empresa);

  // «Cotizar» es la acción destacada; «Convertir» sigue para quien quiera el formulario completo.
  const acciones = page.locator(".acciones").first();
  await expect(acciones.getByRole("link", { name: "Convertir" })).toBeVisible();
  await acciones.getByRole("link", { name: "Cotizar" }).first().click();
  await expect(page).toHaveURL(new RegExp(`/prospectos/${id}/cotizar`));

  const paso = page.getByTestId("cotizar-prospecto");
  await expect(paso).toContainText("No se crea un cliente");
  await expect(paso.getByLabel("Nombre de la cuenta")).toHaveValue(empresa);
  await paso.getByRole("button", { name: "Continuar a la cotización" }).click();

  // La cotización nueva ya trae la cuenta y el contacto; solo falta guardarla.
  await expect(page).toHaveURL(/\/cotizaciones\/nueva\?cuenta=[0-9a-f-]{36}&contacto=[0-9a-f-]{36}/);
  const form = page.locator("main form").first();
  await expect(form).toContainText(empresa);
  await expect(form).toContainText(apellido);
  await expect(page.locator("#f-name")).toHaveValue(`${empresa} · Cotización`);
  const cuenta = new URL(page.url()).searchParams.get("cuenta")!;
  await page.locator("#f-delivery_city").fill("Cali");
  await guardar(page);
  await expect(page).toHaveURL(/\/cotizaciones\/[0-9a-f-]{36}/);
  await expect(page.locator("main")).toContainText(empresa);

  // El prospecto quedó convertido y su cuenta es Prospecto, no Cliente.
  await page.goto(`/prospectos/${id}`);
  await expect(page.locator("main")).toContainText("Convertido");
  await expect(page.locator(".acciones").first().getByRole("link", { name: "Cotizar" })).toHaveCount(0);
  await page.goto(`/cuentas/${cuenta}/editar`);
  await expect(page.locator("#f-account_type")).toHaveValue("Prospecto");
  // Volver a «cotizar» al mismo prospecto ya no pregunta nada: va directo a la cotización de su cuenta.
  await page.goto(`/prospectos/${id}/cotizar`);
  await expect(page).toHaveURL(new RegExp(`/cotizaciones/nueva\\?cuenta=${cuenta}`));
});

test("desde la cotización: la cuenta también encuentra prospectos y elegir uno lleva a confirmarle la cuenta", async ({ page }) => {
  const empresa = unico("Acabados Pacífico");
  const id = await prospecto(page, unico("Mosquera"), empresa);

  await page.goto("/cotizaciones/nueva");
  const campo = page.locator("#f-account_id");
  await campo.click();
  await campo.fill(empresa);
  const opcion = page.getByRole("option").filter({ hasText: empresa });
  await expect(opcion.getByTestId("opcion-prospecto")).toHaveText("Prospecto");
  await opcion.click();
  await expect(page).toHaveURL(new RegExp(`/prospectos/${id}/cotizar`));
  await expect(page.getByTestId("cotizar-prospecto").getByLabel("Nombre de la cuenta")).toHaveValue(empresa);

  // Solo ese campo los ofrece: la búsqueda de cuentas de los demás (pedido, contacto, oportunidad) no trae prospectos.
  const otros = await (await page.request.get(`/api/lookup?object=accounts&q=${encodeURIComponent(empresa)}`)).json();
  expect(otros.results).toEqual([]);
});

test("en el celular, «Cotizar» es la acción destacada del prospecto y «Convertir» queda en «Más»", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const id = await prospecto(page, unico("Rentería"), unico("Cocinas del Valle"));
  const acciones = page.locator(".acciones").first();
  await expect(acciones.locator(".acciones-principal").getByRole("link", { name: "Cotizar" })).toBeVisible();
  await acciones.getByRole("button", { name: "Más" }).click();
  await expect(page.getByRole("dialog", { name: "Más acciones" }).getByRole("link", { name: "Convertir" })).toBeVisible();
  await page.keyboard.press("Escape");
  await acciones.locator(".acciones-principal").getByRole("link", { name: "Cotizar" }).click();
  await expect(page).toHaveURL(new RegExp(`/prospectos/${id}/cotizar`));
  // El paso cabe en la pantalla sin desplazarse a los lados y el botón de continuar se alcanza con el pulgar.
  const boton = page.getByRole("button", { name: "Continuar a la cotización" });
  await expect(boton).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect((await boton.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});
