import { expect, test, type Page } from "@playwright/test";
import { sesion, unico } from "./ayuda";

// Varias cotizaciones en una oportunidad: al crear la segunda, el CRM pregunta si se suma, reemplaza o es una
// alternativa. Sin responder cuenta solo la de menor valor; en la pestaña «Cotizaciones» se marcan las que cuentan.

const guardar = (page: Page) => page.locator("main").getByRole("button", { name: /^Guardar/ }).click();

async function parte(page: Page, nombre: string, destino: string, cantidad: number) {
  await page.goto(destino);
  await page.waitForLoadState("networkidle");
  await page.getByLabel(/Nombre de la cotización/).fill(nombre);
  if (!destino.includes("opportunity=")) {
    await page.getByLabel(/^Cuenta/).fill("Casa Viva");
    await page.getByRole("option", { name: /Casa Viva/i }).first().click();
  }
  await guardar(page);
  await expect(page).toHaveURL(/\/cotizaciones\/[0-9a-f-]{36}/);
  await expect(async () => {
    await page.locator("#ql-product").fill("DEMO-MB-060");
    await page.getByRole("option", { name: /DEMO-MB-060/ }).first().click({ timeout: 2000 });
  }).toPass();
  await page.locator("#ql-qty").fill(String(cantidad));
  await page.getByRole("button", { name: "Agregar" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "DEMO-MB-060" }).first()).toBeVisible();
  return page.url();
}

test.describe("cotizaciones que cuentan en la oportunidad", () => {
  test.use({ storageState: sesion("admin") });

  test("la segunda cotización pregunta qué es; sin responder cuenta la menor y las casillas deciden", async ({ page }) => {
    test.setTimeout(150_000);
    const base = unico("Opciones");

    // La primera crea la oportunidad: una sola no pregunta nada.
    await parte(page, `${base} A`, "/cotizaciones/nueva", 3);
    await expect(page.getByTestId("cotizacion-papel")).toHaveCount(0);
    const oportunidad = await page.evaluate(() => {
      const a = [...document.querySelectorAll<HTMLAnchorElement>('a[href^="/oportunidades/"]')].find((x) => /\/oportunidades\/[0-9a-f-]{36}$/.test(x.getAttribute("href") ?? ""));
      return a?.getAttribute("href") ?? "";
    });
    expect(oportunidad).toMatch(/\/oportunidades\/[0-9a-f-]{36}$/);
    const id = oportunidad.split("/").pop();

    // La segunda (más barata) pregunta. Sin responder, la oportunidad vale la de menor valor y avisa.
    const urlB = await parte(page, `${base} B`, `/cotizaciones/nueva?opportunity=${id}`, 1);
    await expect(page.getByTestId("cotizacion-papel")).toBeVisible();
    await page.goto(`${oportunidad}?tab=cotizaciones`);
    const tarjeta = page.getByTestId("cotizaciones-cuentan");
    await expect(tarjeta.getByTestId("cotizaciones-cuentan-aviso")).toContainText("solo cuenta la de menor valor");
    await expect(tarjeta.getByRole("checkbox", { name: new RegExp(`${base} A`) })).not.toBeChecked();
    await expect(tarjeta.getByRole("checkbox", { name: new RegExp(`${base} B`) })).toBeChecked();
    await expect(tarjeta.getByTestId("cotizaciones-cuentan-total")).toContainText("(1/2)");
    const valorMenor = await tarjeta.getByTestId("cotizaciones-cuentan-total").innerText();

    // Nació la tarea para el dueño.
    await page.goto(`${oportunidad}?tab=historial`);
    await expect(page.getByText(`Marca qué cotizaciones cuentan: ${base} A`, { exact: false }).first()).toBeVisible();

    // Responde en la cotización: «Se suma». La pregunta desaparece y ahora cuentan las dos.
    await page.goto(urlB);
    await page.getByTestId("cotizacion-papel-adds").click();
    await expect(page.getByTestId("cotizacion-papel")).toHaveCount(0);
    await page.goto(`${oportunidad}?tab=cotizaciones`);
    await expect(tarjeta.getByTestId("cotizaciones-cuentan-aviso")).toHaveCount(0);
    await expect(tarjeta.getByTestId("cotizaciones-cuentan-total")).toContainText("(2/2)");
    expect(await tarjeta.getByTestId("cotizaciones-cuentan-total").innerText()).not.toBe(valorMenor);

    // Con las casillas deja solo la A; no se puede guardar sin ninguna marcada.
    await tarjeta.getByRole("checkbox", { name: new RegExp(`${base} B`) }).uncheck();
    await tarjeta.getByRole("checkbox", { name: new RegExp(`${base} A`) }).uncheck();
    await expect(tarjeta.getByTestId("cotizaciones-cuentan-guardar")).toBeDisabled();
    await tarjeta.getByRole("checkbox", { name: new RegExp(`${base} A`) }).check();
    await tarjeta.getByTestId("cotizaciones-cuentan-guardar").click();
    await expect(tarjeta.getByText("Guardado. El valor y el pronóstico ya usan estas cotizaciones.")).toBeVisible();
    await page.reload();
    await expect(tarjeta.getByRole("checkbox", { name: new RegExp(`${base} A`) })).toBeChecked();
    await expect(tarjeta.getByRole("checkbox", { name: new RegExp(`${base} B`) })).not.toBeChecked();
    await expect(tarjeta.getByTestId("cotizaciones-cuentan-total")).toContainText("(1/2)");
    // Queda quién lo cambió, y el historial de la oportunidad muestra antes y después.
    await expect(tarjeta.getByTestId("cotizaciones-cuentan-ultimo")).toContainText("Último cambio de marcas:");
    await tarjeta.getByTestId("cotizaciones-cuentan-ultimo").getByRole("link", { name: "Ver historial" }).click();
    await expect(page.getByRole("cell", { name: "Cotizaciones que cuentan" }).first()).toBeVisible();
  });

  test("en el celular las casillas se marcan con el dedo y «Reemplaza a las anteriores» deja solo la nueva", async ({ page }) => {
    test.setTimeout(150_000);
    const base = unico("Celular");
    await parte(page, `${base} A`, "/cotizaciones/nueva", 2);
    const oportunidad = await page.evaluate(() => {
      const a = [...document.querySelectorAll<HTMLAnchorElement>('a[href^="/oportunidades/"]')].find((x) => /\/oportunidades\/[0-9a-f-]{36}$/.test(x.getAttribute("href") ?? ""));
      return a?.getAttribute("href") ?? "";
    });
    const id = oportunidad.split("/").pop();
    await parte(page, `${base} B`, `/cotizaciones/nueva?opportunity=${id}`, 4);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    const pregunta = page.getByTestId("cotizacion-papel");
    await expect(pregunta).toBeVisible();
    // Botones del tamaño de un dedo.
    const caja = await page.getByTestId("cotizacion-papel-replaces").boundingBox();
    expect(caja!.height).toBeGreaterThanOrEqual(44);
    await page.getByTestId("cotizacion-papel-replaces").click();
    await expect(pregunta).toHaveCount(0);

    await page.goto(`${oportunidad}?tab=cotizaciones`);
    const tarjeta = page.getByTestId("cotizaciones-cuentan");
    await expect(tarjeta.getByRole("checkbox", { name: new RegExp(`${base} B`) })).toBeChecked();
    await expect(tarjeta.getByRole("checkbox", { name: new RegExp(`${base} A`) })).not.toBeChecked();
    const fila = await tarjeta.locator("label").first().boundingBox();
    expect(fila!.height).toBeGreaterThanOrEqual(44);
    // Sin desbordes horizontales.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    // Marca también la A tocando la fila.
    await tarjeta.locator("label").filter({ hasText: `${base} A` }).click();
    await tarjeta.getByTestId("cotizaciones-cuentan-guardar").click();
    await expect(tarjeta.getByTestId("cotizaciones-cuentan-total")).toContainText("(2/2)");
    await expect(tarjeta.getByText("Guardado. El valor y el pronóstico ya usan estas cotizaciones.")).toBeVisible();
  });
});
