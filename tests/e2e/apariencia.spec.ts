import { expect, test, type Page } from "@playwright/test";
import { ingresar, USUARIOS } from "./ayuda";

const raiz = (page: Page, atributo: string) => page.evaluate((a) => document.documentElement.getAttribute(a), atributo);

async function guardarApariencia(page: Page, tema: "Claro" | "Oscuro" | "Según el sistema", vidrio: "Minimalista" | "Transparente" | "Vidrio medio" | "Sólido") {
  await page.goto("/preferencias");
  await page.getByRole("radio", { name: tema }).check();
  await expect(async () => {
    await page.getByRole("button", { name: vidrio }).click();
    await expect(page.getByRole("slider", { name: "Estilo de la app" })).toHaveAttribute("aria-valuetext", vidrio);
  }).toPass();
  await page.getByRole("button", { name: "Guardar preferencias" }).click();
  await expect(page.getByText("Preferencias guardadas")).toBeVisible();
}

test("el tema y el vidrio del perfil se aplican solos al ingresar en otro dispositivo", async ({ page, browser }) => {
  await ingresar(page, USUARIOS.asesora);
  await page.waitForURL(/inicio/);
  await guardarApariencia(page, "Oscuro", "Sólido");

  // Otro dispositivo: un navegador sin ninguna cookie.
  const otro = await browser.newContext();
  const nuevo = await otro.newPage();
  await ingresar(nuevo, USUARIOS.asesora);
  await nuevo.waitForURL(/inicio/);
  await expect.poll(() => raiz(nuevo, "data-theme")).toBe("dark");
  await expect.poll(() => raiz(nuevo, "data-glass")).toBe("solid");
  await nuevo.goto("/preferencias");
  await expect(nuevo.getByRole("slider", { name: "Estilo de la app" })).toHaveAttribute("aria-valuetext", "Sólido");
  await expect(nuevo.getByRole("radio", { name: "Oscuro" })).toBeChecked();
  await otro.close();

  // Queda como estaba para las demás pruebas.
  await guardarApariencia(page, "Según el sistema", "Minimalista");
  await page.reload();
  expect(await raiz(page, "data-theme")).toBeNull();
  expect(await raiz(page, "data-glass")).toBe("minimal");
});

test("la app abre con el estilo minimalista y el vidrio queda como opción en Mis preferencias", async ({ page }) => {
  await ingresar(page, USUARIOS.asesora);
  await page.waitForURL(/inicio/);
  // Por defecto: sin logo ni animación detrás (solo un lavado quieto), tarjetas con desenfoque y la barra clara con el logo navy.
  expect(await raiz(page, "data-glass")).toBe("minimal");
  await expect(page.locator(".brand-backdrop-logo")).toBeHidden();
  await expect.poll(() => page.locator("main .glass").first().evaluate((e) => getComputedStyle(e).backdropFilter)).toContain("blur");
  await expect(page.locator("header.shell-bar .logo-on-light").first()).toBeVisible();
  // La meta del mes va antes de las cuatro cifras, que comparten un solo panel.
  await expect(page.locator(".inicio-cifras > *")).toHaveCount(4);

  // La sala de mando conserva su fondo.
  await page.goto("/indicadores");
  await expect(page.locator(".brand-backdrop")).toBeVisible();

  // Quien prefiera el vidrio lo elige y vuelve el logo de fondo.
  await guardarApariencia(page, "Según el sistema", "Vidrio medio");
  await page.goto("/inicio");
  expect(await raiz(page, "data-glass")).toBeNull();
  await expect(page.locator(".brand-backdrop")).toBeVisible();

  await guardarApariencia(page, "Según el sistema", "Minimalista");
});

test("en un navegador compartido no queda la apariencia de la persona anterior", async ({ page, context }) => {
  await context.addCookies([
    { name: "fp-theme", value: "dark", url: "http://localhost:3000" },
    { name: "fp-glass", value: "solid", url: "http://localhost:3000" },
  ]);
  await page.goto("/login");
  expect(await raiz(page, "data-glass")).toBe("solid");
  await ingresar(page, USUARIOS.asesora);
  await page.waitForURL(/inicio/);
  await expect.poll(() => raiz(page, "data-theme")).toBeNull();
  await expect.poll(() => raiz(page, "data-glass")).toBe("minimal");
});

test("la pestaña del navegador tiene el ícono de Firplak", async ({ page, request }) => {
  const ico = await request.get("/favicon.ico");
  expect(ico.status()).toBe(200);
  expect(ico.headers()["content-type"]).toContain("icon");
  await page.goto("/login");
  await expect(page.locator('link[rel="icon"][href*="favicon.ico"]')).toHaveCount(1);
});
