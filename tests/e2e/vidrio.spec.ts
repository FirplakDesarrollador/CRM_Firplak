import { expect, test, type Page } from "@playwright/test";
import { sesion } from "./ayuda";

test.use({ storageState: sesion("admin") });

const nivel = (page: Page) => page.evaluate(() => document.documentElement.getAttribute("data-glass"));

async function guardar(page: Page) {
  await page.getByRole("button", { name: "Guardar preferencias" }).click();
  await expect(page.getByText("Preferencias guardadas")).toBeVisible();
}

test("la barra de efecto de vidrio cambia el nivel, y solo queda al guardar", async ({ page }) => {
  await page.goto("/preferencias");
  const barra = page.getByRole("slider", { name: "Efecto de vidrio" });
  await expect(barra).toBeVisible();
  // Por defecto, el vidrio de siempre.
  await expect(barra).toHaveAttribute("aria-valuetext", "Medio");
  expect(await nivel(page)).toBeNull();

  // Se ve al moverla, pero al irse sin guardar vuelve lo que había. Reintenta: el primer clic puede llegar antes de que cargue React.
  await expect(async () => {
    await page.getByRole("button", { name: "Sólido" }).click();
    expect(await nivel(page)).toBe("solid");
  }).toPass();
  await page.getByRole("link", { name: "Indicadores" }).first().click();
  await page.waitForURL(/indicadores/);
  await expect.poll(() => nivel(page)).toBeNull();

  // Sólido guardado: sin blur en toda la app y con el logo quieto.
  await page.goto("/preferencias");
  await page.getByRole("button", { name: "Sólido" }).click();
  await guardar(page);
  await page.goto("/indicadores");
  expect(await nivel(page)).toBe("solid");
  await expect.poll(() => page.locator("main .glass").first().evaluate((e) => getComputedStyle(e).backdropFilter)).toBe("none");
  await expect.poll(() => page.locator(".brand-backdrop-logo").evaluate((e) => getComputedStyle(e).animationName)).toBe("none");
  await expect(page.locator(".fondo-animado")).toHaveAttribute("data-movimiento", "no");

  // Con el teclado hasta Transparente: el logo se mueve de nuevo y el blur es menor.
  await page.goto("/preferencias");
  await page.getByRole("slider", { name: "Efecto de vidrio" }).focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("slider", { name: "Efecto de vidrio" })).toHaveAttribute("aria-valuetext", "Transparente");
  await guardar(page);
  await page.goto("/indicadores");
  expect(await nivel(page)).toBe("clear");
  await expect.poll(() => page.locator("main .glass").first().evaluate((e) => getComputedStyle(e).backdropFilter)).toContain("blur(16px)");
  await expect.poll(() => page.locator(".brand-backdrop-logo").evaluate((e) => getComputedStyle(e).animationName)).toBe("logo-deriva");
  await expect(page.locator(".fondo-animado")).toHaveAttribute("data-movimiento", "si");

  // Queda como estaba para las demás pruebas.
  await page.goto("/preferencias");
  await page.getByRole("button", { name: "Medio" }).click();
  await guardar(page);
  await page.reload();
  expect(await nivel(page)).toBeNull();
});

// Tamaño de la vista: compacta, normal (la de siempre) y cómoda. Cambia la base de todo el CRM.
test("el tamaño de la vista agranda o achica todo el CRM, y solo queda al guardar", async ({ page }) => {
  const base = () => page.evaluate(() => [document.documentElement.getAttribute("data-view"), getComputedStyle(document.documentElement).fontSize, getComputedStyle(document.body).fontSize]);
  await page.goto("/preferencias");
  // Por defecto la normal, que no cambia nada: 16 px de base y 14 px de texto.
  await expect(page.getByRole("radio", { name: "Normal" })).toBeChecked();
  expect(await base()).toEqual([null, "16px", "14px"]);

  // Se ve al elegirla, pero al irse sin guardar vuelve la que había.
  await expect(async () => {
    await page.getByRole("radio", { name: "Cómoda" }).check();
    expect(await base()).toEqual(["comfortable", "18.4px", "16.1px"]);
  }).toPass();
  await page.getByRole("link", { name: "Indicadores" }).first().click();
  await page.waitForURL(/indicadores/);
  await expect.poll(async () => (await base())[0]).toBeNull();

  // Compacta guardada: queda en toda la app y al recargar.
  await page.goto("/preferencias");
  await page.getByRole("radio", { name: "Compacta" }).check();
  await guardar(page);
  await page.goto("/cuentas");
  expect(await base()).toEqual(["compact", "14px", "12.25px"]);

  // De vuelta a la normal, para no tocar las demás pruebas.
  await page.goto("/preferencias");
  await expect(page.getByRole("radio", { name: "Compacta" })).toBeChecked();
  await page.getByRole("radio", { name: "Normal" }).check();
  await guardar(page);
  await page.goto("/cuentas");
  expect(await base()).toEqual([null, "16px", "14px"]);
});
