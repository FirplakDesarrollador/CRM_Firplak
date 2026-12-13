import { expect, test } from "@playwright/test";
import { irPorMenu, sesion } from "./ayuda";

test.use({ storageState: sesion("admin") });

// Barra de módulos en computador: seis entradas; las que agrupan varios módulos abren una lista.
test("el menú tiene seis entradas y cada grupo abre sus módulos", async ({ page }) => {
  await page.goto("/inicio");
  const barra = page.getByRole("navigation", { name: "Módulos" });
  await expect(barra.locator(".tab")).toHaveText([/^Inicio$/, /^Clientes/, /^Ventas/, /^Actividades$/, /^Indicadores/, /^Más/]);
  await expect(barra.getByRole("link", { name: "Inicio" })).toHaveAttribute("aria-current", "page");
  // La barra no se desplaza de lado: todo cabe.
  expect(await barra.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);

  await barra.getByRole("button", { name: "Clientes" }).click();
  await expect(barra.getByRole("menuitem")).toHaveText([/Cuentas/, /Contactos/, /Prospectos/]);
  await page.keyboard.press("Escape");
  await expect(barra.getByRole("menu")).toHaveCount(0);

  await barra.getByRole("button", { name: "Ventas" }).click();
  await expect(barra.getByRole("menuitem")).toHaveText([/Oportunidades/, /Cotizaciones/, /Pedidos/, /Aprobaciones/, /Productos/]);
  await barra.getByRole("menuitem", { name: "Cotizaciones" }).click();
  await expect(page).toHaveURL(/\/cotizaciones/);
  // El grupo del módulo abierto queda marcado y dice cuál es; la lista se cierra sola.
  await expect(barra.getByRole("menu")).toHaveCount(0);
  await expect(barra.locator(".tab-activa")).toHaveText(/Ventas.*Cotizaciones/);

  await irPorMenu(page, "Indicadores", "Pronóstico");
  await expect(page).toHaveURL(/\/pronostico/);
  await irPorMenu(page, "Más", "Configuración");
  await expect(page).toHaveURL(/\/configuracion/);
});
