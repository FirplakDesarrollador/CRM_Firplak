import { expect, test } from "@playwright/test";
import { sesion } from "./ayuda";

test.describe("Búsqueda en las listas", () => {
  test.use({ storageState: sesion("admin") });

  test("la lista sigue lo que se escribe, encuentra nombres parecidos y vuelve completa al borrar", async ({ page }) => {
    await page.goto("/cuentas");
    const buscador = page.getByPlaceholder("Buscar en esta lista…");
    const casaViva = page.getByRole("link", { name: "Almacenes Casa Viva" }).first();
    const otra = page.getByRole("link", { name: "Estudio Lineal Arquitectos" }).first();

    // Sin Enter: al escribir, la lista se reduce a lo que coincide.
    await buscador.fill("Casa Viva");
    await expect(page).toHaveURL(/q=Casa\+Viva/);
    await expect(casaViva).toBeVisible();
    await expect(otra).toHaveCount(0);

    // Con un error de escritura y sin tilde, la sigue encontrando.
    await buscador.fill("almacénes casa biba");
    await expect(page).toHaveURL(/biba/);
    await expect(casaViva).toBeVisible();

    // Algo que no se parece a nada: lista vacía, sin la cuenta.
    await buscador.fill("zzzzqqqq");
    await expect(page).toHaveURL(/zzzzqqqq/);
    await expect(casaViva).toHaveCount(0);

    // Al borrar todo, vuelve la lista completa (tampoco hace falta Enter) y el buscador conserva el foco.
    await buscador.fill("");
    await expect(page).not.toHaveURL(/q=/);
    await expect(page.getByRole("link", { name: "Estudio Lineal Arquitectos" }).or(casaViva).first()).toBeVisible();
    await expect(buscador).toBeFocused();
  });

  test("una oportunidad mal escrita aparece al buscarla bien escrita", async ({ page }) => {
    await page.goto("/oportunidades?scope=all");
    const buscador = page.getByPlaceholder("Buscar en esta lista…");
    await buscador.fill("Casa Biva");
    await expect(page).toHaveURL(/Biva/);
    await expect(page.getByRole("link", { name: /Casa Viva/ }).first()).toBeVisible();
  });
});
