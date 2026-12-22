import { expect, test, type Page } from "@playwright/test";
import { sesion, unico } from "./ayuda";

// «Marcar ganada» con cotizaciones abiertas pregunta cuáles se ganaron: algunas → lo ganado se separa en su propia
// oportunidad y la original sigue abierta con lo que falta; todas («Seleccionar todas») → la oportunidad queda ganada.

const guardar = (page: Page) => page.locator("main").getByRole("button", { name: /^Guardar/ }).click();

async function buscarYElegir(page: Page, campo: string | RegExp, texto: string) {
  await page.getByLabel(campo).fill(texto);
  await page.getByRole("option", { name: new RegExp(texto, "i") }).first().click();
}

test.describe("ganar eligiendo cotizaciones", () => {
  test.use({ storageState: sesion("admin") });

  test("algunas se separan ganadas y la original sigue abierta; todas la ganan", async ({ page }) => {
    test.setTimeout(120_000);
    const base = unico("Torres");
    const parte = async (nombre: string, destino: string) => {
      await page.goto(destino);
      await page.waitForLoadState("networkidle");
      await page.getByLabel(/Nombre de la cotización/).fill(nombre);
      if (!destino.includes("opportunity=")) await buscarYElegir(page, /^Cuenta/, "Casa Viva");
      await guardar(page);
      await expect(page).toHaveURL(/\/cotizaciones\/[0-9a-f-]{36}/);
      await expect(async () => {
        await page.locator("#ql-product").fill("DEMO-MB-060");
        await page.getByRole("option", { name: /DEMO-MB-060/ }).first().click({ timeout: 2000 });
      }).toPass();
      await page.getByRole("button", { name: "Agregar" }).click();
      await expect(page.getByRole("listitem").filter({ hasText: "DEMO-MB-060" }).first()).toBeVisible();
    };

    // La primera cotización crea la oportunidad; las otras dos entran a la misma.
    await parte(`${base} 1`, "/cotizaciones/nueva");
    const oportunidad = await page.evaluate(() => {
      const a = [...document.querySelectorAll<HTMLAnchorElement>('a[href^="/oportunidades/"]')].find((x) => /\/oportunidades\/[0-9a-f-]{36}$/.test(x.getAttribute("href") ?? ""));
      return a?.getAttribute("href") ?? "";
    });
    expect(oportunidad).toMatch(/\/oportunidades\/[0-9a-f-]{36}$/);
    const id = oportunidad.split("/").pop();
    await parte(`${base} 2`, `/cotizaciones/nueva?opportunity=${id}`);
    await parte(`${base} 3`, `/cotizaciones/nueva?opportunity=${id}`);

    // La ventana lista las tres; sin elegir ninguna no deja continuar, y «Volver» no cambia nada.
    await page.goto(oportunidad);
    await page.getByRole("button", { name: "Marcar ganada" }).click();
    const ventana = page.getByRole("dialog");
    await expect(ventana.getByRole("heading", { name: "¿Qué cotizaciones se ganaron?" })).toBeVisible();
    for (const n of [1, 2, 3]) await expect(ventana.getByText(`${base} ${n}`)).toBeVisible();
    await expect(ventana.getByRole("button", { name: "Marcar ganada" })).toBeDisabled();
    await expect(ventana.getByText("(0/3)")).toBeVisible();

    // Solo la 1: se separa ganada; esta sigue abierta con las otras dos.
    await ventana.getByRole("checkbox", { name: new RegExp(`${base} 1`) }).check();
    await expect(ventana.getByText("(1/3)")).toBeVisible();
    await ventana.getByRole("button", { name: "Marcar ganada" }).click();
    await expect(page.getByText("Lo ganado quedó en su propia oportunidad ganada. Esta sigue abierta con lo que falta.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Marcar perdida" })).toBeVisible();

    // Las dos que quedan, con «Seleccionar todas»: la oportunidad queda ganada.
    await page.getByRole("button", { name: "Marcar ganada" }).click();
    await expect(ventana.getByText(`${base} 1`)).toHaveCount(0);
    await ventana.getByRole("checkbox", { name: "Seleccionar todas" }).check();
    await expect(ventana.getByText("(2/2)")).toBeVisible();
    await ventana.getByRole("button", { name: "Marcar ganada" }).click();
    await expect(page.getByRole("button", { name: "Ganada" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Marcar perdida" })).toHaveCount(0);
  });
});
