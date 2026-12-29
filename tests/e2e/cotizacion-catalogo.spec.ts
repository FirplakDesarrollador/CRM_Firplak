import { expect, test, type Page } from "@playwright/test";
import { sesion, unico } from "./ayuda";

// Buscar en el catálogo desde la cotización: palabras en cualquier orden, filtros que se acotan entre sí y varios
// productos agregados de una vez, con el precio de la lista de la cotización. En el celular ocupa la pantalla.

const guardar = (page: Page) => page.locator("main").getByRole("button", { name: /^Guardar/ }).click();

async function cotizacionNueva(page: Page) {
  const cuenta = unico("Distribuidora Catálogo");
  await page.goto("/cuentas/nueva");
  await page.getByLabel(/Nombre de la cuenta/).fill(cuenta);
  await page.locator("#f-industry").selectOption({ label: "Canal Distribución" });
  await guardar(page);
  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);
  await page.goto("/cotizaciones/nueva");
  await page.waitForLoadState("networkidle");
  await page.getByLabel(/Nombre de la cotización/).fill(unico("Cotización catálogo"));
  const entrada = page.getByLabel(/^Cuenta/);
  await entrada.fill(cuenta);
  await page.getByRole("option", { name: new RegExp(cuenta, "i") }).first().click();
  await page.locator("#f-delivery_city").fill("Cali");
  await guardar(page);
  await expect(page).toHaveURL(/\/cotizaciones\/[0-9a-f-]{36}/);
}

test.describe("Catálogo en la cotización", () => {
  test.use({ storageState: sesion("admin") });

  test("busca con palabras sueltas, filtra y agrega varios productos de una vez", async ({ page }) => {
    await cotizacionNueva(page);
    await page.getByTestId("catalogo-abrir").first().click();
    const panel = page.getByRole("dialog", { name: "Buscar en el catálogo" });
    await expect(panel).toBeVisible();
    const filas = panel.getByTestId("catalogo-fila");
    await expect(filas.first()).toBeVisible();
    const todos = await panel.getByTestId("catalogo-cuenta").innerText();

    // Palabras en otro orden y sin tilde: encuentra la bañera por su medida y su nombre.
    await panel.getByTestId("catalogo-texto").fill("170 banera");
    await expect(filas).toHaveCount(1);
    await expect(filas.first()).toContainText("DEMO-BA-170");
    await expect(panel.getByTestId("catalogo-cuenta")).toHaveText("1 producto");
    await filas.first().getByRole("button", { name: /^Agregar/ }).click();
    await filas.first().getByRole("button", { name: /^Una más de/ }).click();
    await expect(filas.first().getByRole("spinbutton")).toHaveValue("2");

    // Lo elegido se conserva al buscar otra cosa; un filtro acota la lista y se quita con su ficha.
    await panel.getByTestId("catalogo-texto").fill("");
    await expect(panel.getByTestId("catalogo-cuenta")).toHaveText(todos);
    const familia = panel.getByTestId("catalogo-filtro-family");
    const opcion = await familia.locator("option").nth(1).getAttribute("value");
    await familia.selectOption(opcion!);
    await expect(panel.getByTestId("catalogo-activos")).toContainText(opcion!);
    await expect(panel.getByTestId("catalogo-cuenta")).not.toHaveText(todos);
    await panel.getByRole("button", { name: /^Quitar filtro/ }).click();
    await expect(panel.getByTestId("catalogo-cuenta")).toHaveText(todos);

    await panel.getByTestId("catalogo-texto").fill("DEMO-MB-060");
    await expect(filas.first()).toContainText("DEMO-MB-060");
    await filas.first().getByRole("button", { name: /^Agregar/ }).click();
    await expect(panel.getByTestId("catalogo-resumen")).toContainText("2 productos");

    // Algo que no existe: lo dice y ofrece buscar también sin precio.
    await panel.getByTestId("catalogo-texto").fill("zzzzqqqq");
    await expect(panel.getByText("Ningún producto coincide")).toBeVisible();

    await panel.getByTestId("catalogo-agregar").click();
    await expect(panel).toBeHidden();
    const lineas = page.locator("main").getByRole("listitem");
    await expect(lineas.filter({ hasText: "DEMO-BA-170" }).first()).toBeVisible();
    await expect(lineas.filter({ hasText: "DEMO-MB-060" }).first()).toBeVisible();
    await expect(lineas.filter({ hasText: "DEMO-BA-170" }).getByLabel("Cantidad").first()).toHaveValue("2");
  });

  test("en el celular ocupa la pantalla, los filtros se despliegan y el botón de agregar queda a la mano", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await cotizacionNueva(page);
    await page.getByTestId("catalogo-abrir").last().click();
    const panel = page.getByRole("dialog", { name: "Buscar en el catálogo" });
    await expect(panel).toBeVisible();
    const caja = await panel.boundingBox();
    expect(Math.round(caja!.width)).toBe(390);
    expect(Math.round(caja!.height)).toBe(844);

    // Los filtros empiezan plegados y se abren con su botón.
    const familia = panel.getByTestId("catalogo-filtro-family");
    await expect(familia).toBeHidden();
    await panel.getByRole("button", { name: /^Filtros/ }).click();
    await expect(familia).toBeVisible();
    await panel.getByRole("button", { name: /^Filtros/ }).click();

    const fila = panel.getByTestId("catalogo-fila").first();
    await fila.getByRole("button", { name: /^Agregar/ }).click();
    // Los controles se tocan con el dedo: al menos 40 px, y el botón final a lo ancho, dentro de la pantalla.
    const mas = await fila.getByRole("button", { name: /^Una más de/ }).boundingBox();
    expect(mas!.height).toBeGreaterThanOrEqual(40);
    const agregar = await panel.getByTestId("catalogo-agregar").boundingBox();
    expect(agregar!.width).toBeGreaterThan(330);
    expect(agregar!.y + agregar!.height).toBeLessThanOrEqual(844);
    const nombre = (await fila.locator("p").first().innerText()).trim();
    await panel.getByTestId("catalogo-agregar").click();
    await expect(panel).toBeHidden();
    await expect(page.locator("main").getByText(nombre).filter({ visible: true }).first()).toBeVisible();
  });
});
