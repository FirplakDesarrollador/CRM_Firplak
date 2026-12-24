import { expect, test, type Page } from "@playwright/test";
import { sesion, unico } from "./ayuda";

// Sucursal del mismo cliente en la otra unidad de negocio (Firplak / CEFI): nace como Prospecto con los datos
// generales, comparte los contactos elegidos y recibe las oportunidades de carpintería de obra hechas en Firplak.

test.use({ storageState: sesion("admin") });

const guardar = (page: Page) => page.locator("main").getByRole("button", { name: /^Guardar/ }).click();

test("de la cuenta Firplak se crea la sucursal CEFI con un contacto compartido y se le pasa una oportunidad de carpintería", async ({ page }) => {
  const nombre = unico("Constructora Dos Unidades");
  await page.goto("/cuentas/nueva");
  await page.getByLabel(/Nombre de la cuenta/).fill(nombre);
  await page.locator("#f-industry").selectOption({ label: "Canal Constructores" });
  await guardar(page);
  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);
  const firplak = page.url().split("/cuentas/")[1].split(/[?#]/)[0];

  const apellido = unico("Compartida");
  await page.goto(`/contactos/nuevo?account=${firplak}`);
  await page.waitForLoadState("networkidle");
  await page.getByLabel(/Apellidos/).fill(apellido);
  await guardar(page);
  // Creado desde la cuenta, vuelve a ella con el contacto en la lista.
  await expect(page.locator("main").getByRole("link", { name: new RegExp(apellido, "i") }).first()).toBeVisible();

  // La oportunidad de carpintería, hecha por error en la cuenta de Firplak.
  const negocio = unico("Closets a medida");
  await page.goto(`/oportunidades/nueva?account=${firplak}`);
  await page.waitForLoadState("networkidle");
  await page.getByLabel(/Nombre de la oportunidad/).fill(negocio);
  await page.getByLabel(/Valor/).first().fill("50000000");
  await page.locator("#f-sale_type").selectOption("Carpintería de Obra");
  if (await page.locator("#f-delivery_city").count()) await page.locator("#f-delivery_city").fill("Medellín");
  if (await page.locator("#f-delivery_address").count()) await page.locator("#f-delivery_address").fill("Cra 43A # 1-50");
  await guardar(page);
  await expect(page).toHaveURL(/\/oportunidades\/[0-9a-f-]{36}/);
  const oportunidad = page.url();
  // Sin sucursal todavía: el aviso manda a crearla.
  await expect(page.getByTestId("unidad-equivocada")).toContainText("todavía no tiene sucursal allá");

  // Se crea la sucursal CEFI, compartiendo el contacto.
  await page.goto(`/cuentas/${firplak}`);
  await page.getByTestId("crear-sucursal").click();
  const dialogo = page.getByRole("dialog");
  await expect(dialogo).toContainText("como Prospecto");
  await dialogo.getByRole("checkbox", { name: new RegExp(apellido, "i") }).check();
  await dialogo.getByRole("button", { name: "Crear sucursal", exact: true }).click();
  await expect(page).not.toHaveURL(new RegExp(firplak));
  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);
  const cefi = page.url().split("/cuentas/")[1].split(/[?#]/)[0];
  await expect(page.getByTestId("unidad-cefi")).toBeVisible();
  await expect(page.getByTestId("sucursal-hermana")).toContainText("también tiene sucursal en Firplak");
  await expect(page.locator("main").getByRole("link", { name: new RegExp(apellido, "i") })).toBeVisible();
  // Ya no ofrece crear otra, ni allá ni en la original.
  await expect(page.getByTestId("crear-sucursal")).toHaveCount(0);
  await page.goto(`/cuentas/${firplak}`);
  await expect(page.getByTestId("crear-sucursal")).toHaveCount(0);
  await expect(page.getByTestId("sucursal-hermana")).toContainText("también tiene sucursal en CEFI");

  // La oportunidad se pasa a la sucursal CEFI.
  await page.goto(oportunidad);
  await page.getByTestId("unidad-equivocada").getByRole("button", { name: "Pasar a sucursal CEFI" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Pasar a CEFI", exact: true }).click();
  await expect(page.getByTestId("unidad-equivocada")).toHaveCount(0);
  await page.goto(`/cuentas/${cefi}`);
  await expect(page.locator("main").getByRole("link", { name: new RegExp(negocio, "i") }).first()).toBeVisible();
});

test.describe("en el celular", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("«Crear sucursal» abre su propia hoja, con los botones a la vista, y el asa la sube y la baja", async ({ page }) => {
    const nombre = unico("Constructora Hoja Sucursal");
    await page.goto("/cuentas/nueva");
    await page.getByLabel(/Nombre de la cuenta/).fill(nombre);
    await page.locator("#f-industry").selectOption({ label: "Canal Constructores" });
    await guardar(page);
    await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);

    await page.locator("main").getByRole("button", { name: /^Más/ }).click();
    await page.getByTestId("crear-sucursal").click();
    const hoja = page.locator("dialog.hoja-dialogo");
    await expect(hoja).toBeVisible();
    // La hoja «Más» se cerró: esta no queda metida dentro de ella.
    await expect(page.locator(".acciones-resto:popover-open")).toHaveCount(0);
    // Pegada abajo, a todo el ancho, y con «Crear sucursal» visible sin desplazarse.
    await expect.poll(async () => hoja.evaluate((el) => Math.round(window.innerHeight - el.getBoundingClientRect().bottom))).toBe(0);
    await expect(hoja.getByRole("button", { name: "Crear sucursal", exact: true })).toBeInViewport();
    const alto = async () => hoja.evaluate((el) => el.getBoundingClientRect().height);
    const inicial = await alto();
    // El asa la sube a casi toda la pantalla y la vuelve a bajar.
    await hoja.locator(".hoja-asa").click();
    await expect.poll(alto).toBeGreaterThan(844 * 0.85);
    await hoja.locator(".hoja-asa").click();
    await expect.poll(alto).toBeLessThanOrEqual(inicial + 1);
    await hoja.getByRole("button", { name: "Volver" }).click();
    await expect(hoja).toHaveCount(0);
  });
});
