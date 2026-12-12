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
  const barra = page.getByRole("slider", { name: "Estilo de la app" });
  await expect(barra).toBeVisible();
  // Por defecto, el estilo minimalista.
  await expect(barra).toHaveAttribute("aria-valuetext", "Minimalista");
  expect(await nivel(page)).toBe("minimal");

  // Se ve al moverla, pero al irse sin guardar vuelve lo que había. Reintenta: el primer clic puede llegar antes de que cargue React.
  await expect(async () => {
    await page.getByRole("button", { name: "Sólido" }).click();
    expect(await nivel(page)).toBe("solid");
  }).toPass();
  await page.getByRole("link", { name: "Indicadores" }).first().click();
  await page.waitForURL(/indicadores/);
  await expect.poll(() => nivel(page)).toBe("minimal");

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
  await page.getByRole("slider", { name: "Estilo de la app" }).focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("slider", { name: "Estilo de la app" })).toHaveAttribute("aria-valuetext", "Transparente");
  // Un paso más a la derecha, el vidrio medio: es el nivel sin atributo.
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("slider", { name: "Estilo de la app" })).toHaveAttribute("aria-valuetext", "Vidrio medio");
  expect(await nivel(page)).toBeNull();
  await page.keyboard.press("ArrowLeft");
  await guardar(page);
  await page.goto("/indicadores");
  expect(await nivel(page)).toBe("clear");
  await expect.poll(() => page.locator("main .glass").first().evaluate((e) => getComputedStyle(e).backdropFilter)).toContain("blur(16px)");
  await expect.poll(() => page.locator(".brand-backdrop-logo").evaluate((e) => getComputedStyle(e).animationName)).toBe("logo-deriva");
  await expect(page.locator(".fondo-animado")).toHaveAttribute("data-movimiento", "si");

  // Queda como estaba para las demás pruebas.
  await page.goto("/preferencias");
  await page.getByRole("button", { name: "Minimalista" }).click();
  await guardar(page);
  await page.reload();
  expect(await nivel(page)).toBe("minimal");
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

// Sala de mando: Indicadores se ve siempre oscuro, también con el tema claro; al salir, la app vuelve a su tema.
test("Indicadores es una sala de mando oscura aunque el tema sea claro, y al salir vuelve el tema claro", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  const fondo = () => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
  await page.goto("/indicadores");
  await expect(page.locator(".sala")).toBeVisible();
  await expect.poll(fondo).toBe("rgb(4, 9, 15)");
  // El texto es claro sobre el fondo oscuro y los controles del navegador también van en oscuro.
  await expect.poll(() => page.getByRole("heading", { level: 1 }).evaluate((e) => getComputedStyle(e).color)).toBe("rgb(243, 249, 254)");
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe("dark");
  // El tema guardado no cambia: es solo esta pantalla.
  expect(await page.evaluate(() => document.documentElement.getAttribute("data-theme"))).toBeNull();
  // La barra de filtros de las ventas queda justo debajo de la cabecera de la app.
  await expect.poll(() => page.locator(".sala").evaluate((e) => parseFloat(getComputedStyle(e).getPropertyValue("--sala-tope")))).toBeGreaterThan(40);
  await page.getByRole("link", { name: "Metas" }).first().click();
  await page.waitForURL(/metas/);
  await expect.poll(fondo).toBe("rgb(245, 246, 247)");
});
