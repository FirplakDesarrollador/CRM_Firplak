import { expect, test } from "@playwright/test";
import { sesion, unico } from "./ayuda";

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

  test("lo más parecido a lo buscado sale primero, en la lista y en el buscador de un formulario", async ({ page }) => {
    // Tres cuentas creadas de la menos a la más parecida: la búsqueda las devuelve al revés.
    const clave = unico("Qzx").replace(/\s+/g, "");
    for (const nombre of [`Grupo ${clave}`, `${clave} Hogar`, clave]) {
      await page.goto("/cuentas/nueva");
      await page.getByLabel(/Nombre de la cuenta/).fill(nombre);
      await page.locator("#f-industry").selectOption({ label: "Canal Constructores" });
      await page.locator("main").getByRole("button", { name: /^Guardar/ }).click();
      await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);
    }
    await page.goto(`/cuentas?q=${clave}`);
    const enLista = page.locator("main").getByRole("link", { name: new RegExp(clave, "i") });
    await expect(enLista).toHaveCount(3);
    const textos = (await enLista.allInnerTexts()).map((t) => t.trim().toLowerCase());
    const k = clave.toLowerCase();
    expect(textos).toEqual([k, `${k} hogar`, `grupo ${k}`]);

    // Si la persona elige un orden, se respeta el suyo.
    await page.goto(`/cuentas?q=${clave}&sort=name&dir=desc`);
    await expect(enLista).toHaveCount(3);
    expect((await enLista.allInnerTexts()).map((t) => t.trim().toLowerCase())).toEqual([`${k} hogar`, k, `grupo ${k}`]);

    // El buscador de cuenta de un formulario también pone primero la más parecida.
    await page.goto("/oportunidades/nueva");
    await page.waitForLoadState("networkidle");
    const cuenta = page.getByRole("combobox", { name: "Cuenta" });
    await cuenta.click();
    await cuenta.pressSequentially(clave, { delay: 20 });
    const opciones = page.getByRole("option", { name: new RegExp(clave, "i") });
    await expect(opciones).toHaveCount(3);
    const primeras = (await opciones.allInnerTexts()).map((t) => t.trim().toLowerCase());
    expect(primeras[0].startsWith(k) && !primeras[0].startsWith(`${k} hogar`)).toBe(true);
    expect(primeras[1].startsWith(`${k} hogar`)).toBe(true);
    expect(primeras[2].startsWith(`grupo ${k}`)).toBe(true);
  });
});
