import { expect, test } from "@playwright/test";
import { sesion } from "./ayuda";

test.use({ storageState: sesion("admin") });

// Los enlaces a fichas ya no se precargan al aparecer en pantalla (solo al poner el cursor, el dedo o el foco):
// deben seguir abriendo la ficha con el mouse y con el teclado, y las pestañas de la ficha deben seguir cambiando.
test("Fichas: la fila de la lista abre la ficha con el mouse y con el teclado, y sus pestañas cambian", async ({ page }) => {
  await page.goto("/cuentas");
  const enlace = page.locator("tbody a[href^='/cuentas/']").filter({ visible: true }).first();
  const nombre = (await enlace.innerText()).trim();
  const destino = await enlace.getAttribute("href");

  await enlace.hover();
  await enlace.click();
  await expect(page).toHaveURL(new RegExp(`${destino}$`));
  await expect(page.getByRole("heading", { name: nombre })).toBeVisible();

  await page.getByRole("tab", { name: "Detalles" }).click();
  await expect(page).toHaveURL(/tab=detalles/);
  await expect(page.getByRole("tab", { name: "Detalles" })).toHaveAttribute("aria-selected", "true");
  // La ficha trae sus datos completos en una sola carga: propietario, permisos y franjas de la cabecera.
  await expect(page.getByRole("link", { name: "Editar" })).toBeVisible();

  await page.goto("/cuentas");
  const otra = page.locator("tbody a[href^='/cuentas/']").filter({ visible: true }).first();
  await otra.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`${destino}$`));
  await expect(page.getByRole("heading", { name: nombre })).toBeVisible();
});

// Las pestañas de la ficha no se apilan en el historial: volver regresa a la lista con su búsqueda, no a la pestaña anterior.
test("Fichas: tras cambiar de pestañas, volver regresa a la lista como estaba filtrada", async ({ page }) => {
  await page.goto("/cuentas?q=a");
  const enlace = page.locator("tbody a[href^='/cuentas/']").filter({ visible: true }).first();
  const destino = await enlace.getAttribute("href");
  await enlace.click();
  await expect(page).toHaveURL(new RegExp(`${destino}$`));

  for (const [nombre, clave] of [["Detalles", "detalles"], ["Equipo", "equipo"], ["Documentos", "documentos"]] as const) {
    await page.getByRole("tab", { name: nombre }).click();
    await expect(page).toHaveURL(new RegExp(`tab=${clave}`));
    await expect(page.getByRole("tab", { name: nombre })).toHaveAttribute("aria-selected", "true");
  }

  await page.goBack();
  await expect(page).toHaveURL(/\/cuentas\?q=a$/);
  await expect(page.locator("tbody a[href^='/cuentas/']").filter({ visible: true }).first()).toBeVisible();
});

// Una pantalla ya visitada se reusa 30 s (staleTimes en next.config.ts): volver a ella desde el menú no la pide otra
// vez al servidor. Y la medición de velocidad (PerfBeacon) deja sus muestras en la base.
test("Navegación: volver a una pantalla recién visitada no la pide de nuevo, y la velocidad se mide", async ({ page }) => {
  let pedidas = 0;
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.pathname === "/actividades" && url.searchParams.has("_rsc") && !r.headers()["next-router-prefetch"]) pedidas += 1;
  });
  const medicion = page.waitForRequest((r) => r.url().includes("/rpc/perf_log") && r.method() === "POST");

  await page.goto("/cuentas");
  await page.getByRole("link", { name: "Actividades", exact: true }).first().click();
  await expect(page).toHaveURL(/\/actividades$/);
  await expect(page.getByRole("heading", { name: "Mi agenda" })).toBeVisible();
  const primera = pedidas;
  expect(primera).toBeGreaterThan(0);

  await page.getByRole("link", { name: "Inicio", exact: true }).last().click();
  await expect(page).toHaveURL(/\/inicio$/);
  await page.getByRole("link", { name: "Actividades", exact: true }).first().click();
  await expect(page).toHaveURL(/\/actividades$/);
  await expect(page.getByRole("heading", { name: "Mi agenda" })).toBeVisible();
  expect(pedidas).toBe(primera);

  const filas = (await medicion).postDataJSON().p_rows as { kind: string; route: string; total_ms: number }[];
  expect(filas.length).toBeGreaterThan(0);
  expect(filas.every((f) => ["load", "nav", "cache"].includes(f.kind) && f.route.startsWith("/") && f.total_ms >= 0)).toBe(true);
});
