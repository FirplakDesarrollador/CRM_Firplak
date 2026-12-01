import { expect, test, type Page } from "@playwright/test";
import { sesion, unico } from "./ayuda";

// El correo de facturación electrónica de una cuenta admite varias direcciones separadas por punto y coma: se guardan
// limpias (minúsculas, sin repetir), cada una sale como enlace en el detalle y una mal escrita no deja guardar.

const guardar = (page: Page) => page.locator("main").getByRole("button", { name: /^Guardar/ }).click();
// En computador los campos de la cuenta están en la pestaña «Detalles»; en teléfono ya se ven.
async function detalles(page: Page) {
  const tab = page.getByRole("tab", { name: "Detalles" });
  await tab.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
  if (await tab.isVisible()) await tab.click();
}

test.describe("correos de facturación electrónica de la cuenta", () => {
  test.use({ storageState: sesion("admin") });

  test("varias direcciones separadas por punto y coma", async ({ page }) => {
    const cuenta = unico("Distribuidora Varios Correos");
    await page.goto("/cuentas/nueva");
    await page.getByLabel(/Nombre de la cuenta/).fill(cuenta);
    await page.locator("#f-industry").selectOption({ label: "Canal Distribución" });

    // Una dirección mal escrita entre varias: no guarda y lo dice en el campo.
    await page.locator("#f-einvoice_email").fill("facturas@varios.example; sin-arroba");
    await guardar(page);
    await expect(page.getByText("Correo no válido")).toBeVisible();

    await page.locator("#f-einvoice_email").fill("Facturas@Varios.example ; compras@varios.example;facturas@varios.example");
    await guardar(page);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/Distribuidora Varios Correos/i);
    await detalles(page);
    await expect(page.getByRole("link", { name: "facturas@varios.example" })).toHaveAttribute("href", "mailto:facturas@varios.example");
    await expect(page.getByRole("link", { name: "compras@varios.example" })).toHaveAttribute("href", "mailto:compras@varios.example");
    await expect(page.getByRole("link", { name: "facturas@varios.example" })).toHaveCount(1);

    // Al editar, el campo trae las direcciones ya limpias y vuelve a guardar sin tocarlas.
    await page.getByRole("link", { name: /^Editar/ }).first().click();
    await expect(page.locator("#f-einvoice_email")).toHaveValue("facturas@varios.example; compras@varios.example");
    await guardar(page);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/Distribuidora Varios Correos/i);
    await detalles(page);
    await expect(page.getByRole("link", { name: "compras@varios.example" })).toBeVisible();
  });
});
