import { expect, test } from "@playwright/test";
import { sesion } from "./ayuda";

// Listas en el celular: son filas que bajan con la página (sin un alto propio dentro del cual haya que tocar para
// seguir bajando) y sin desplazamiento de lado; al cambiar de página la tabla se queda en pantalla, sin el esqueleto
// de carga, y la lista vuelve a su inicio.

test.use({ storageState: sesion("admin") });

test("la lista de cuentas baja con la página y no se mueve de lado", async ({ page }) => {
  await page.goto("/cuentas");
  const lista = page.getByTestId("lista-filas");
  await expect(lista.locator("li[data-fila]").first()).toBeVisible();
  await expect(page.locator("[data-lista] table")).toBeHidden();
  const medidas = await lista.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { maxHeight: cs.maxHeight, alto: el.clientHeight, contenido: el.scrollHeight, ancho: el.clientWidth, anchoContenido: el.scrollWidth };
  });
  // Sin alto máximo: todo su contenido está a la vista y no tiene desplazamiento propio, ni vertical ni de lado.
  expect(medidas.maxHeight).toBe("none");
  expect(medidas.contenido).toBeLessThanOrEqual(medidas.alto + 1);
  expect(medidas.anchoContenido).toBeLessThanOrEqual(medidas.ancho);
});

test("cambiar de página deja la tabla en pantalla y vuelve al inicio de la lista", async ({ page }) => {
  // La lista del demo con más de una página.
  let lista = "";
  for (const ruta of ["/productos", "/actividades", "/contactos", "/cuentas", "/oportunidades"]) {
    await page.goto(ruta);
    await page.waitForLoadState("networkidle");
    if (await page.getByRole("link", { name: "Siguiente" }).count()) { lista = ruta; break; }
  }
  expect(lista, "ninguna lista del demo tiene más de una página").not.toBe("");

  const primera = await page.locator("[data-lista] li[data-fila]").first().innerText();
  // El esqueleto de carga de toda la página no debe aparecer al paginar.
  await page.evaluate(() => {
    (window as unknown as { __esqueleto: boolean }).__esqueleto = false;
    new MutationObserver(() => {
      if (document.querySelector('[aria-busy="true"][aria-label="Cargando"]')) (window as unknown as { __esqueleto: boolean }).__esqueleto = true;
    }).observe(document.body, { childList: true, subtree: true });
  });
  await page.getByRole("link", { name: "Siguiente" }).scrollIntoViewIfNeeded();
  await page.getByRole("link", { name: "Siguiente" }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByText(/Página 2 de \d+/)).toBeVisible();
  await expect(page.locator("[data-lista] li[data-fila]").first()).not.toHaveText(primera);
  expect(await page.evaluate(() => (window as unknown as { __esqueleto: boolean }).__esqueleto)).toBe(false);
  // La lista quedó a la vista desde su inicio.
  await expect.poll(() => page.locator("[data-lista]").evaluate((el) => Math.round(el.getBoundingClientRect().top))).toBeGreaterThanOrEqual(-1);
  await expect(page.locator("[data-lista]")).not.toHaveAttribute("data-cargando", "");
});
