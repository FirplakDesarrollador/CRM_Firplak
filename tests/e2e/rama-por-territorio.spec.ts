import { expect, test } from "@playwright/test";
import { sesion, unico } from "./ayuda";

// Promotores que ven solo los clientes de su territorio: el rol se marca con «Solo su territorio» y el punto de
// entrega lleva su departamento (se deduce de la ciudad o se elige). La regla de quién ve qué se prueba en la base.

test.use({ storageState: sesion("admin") });

test("el rol se marca «Solo su territorio» y la tienda guarda su departamento, deducido o elegido", async ({ page }) => {
  test.setTimeout(120_000);
  // Rol nuevo: nace sin la marca; se marca, se guarda y sigue marcada al volver.
  const rol = unico("Promotores Prueba");
  await page.goto("/configuracion/roles");
  await page.locator("#role-name").fill(rol);
  await page.getByRole("button", { name: "Crear rol" }).click();
  const fila = page.locator("li").filter({ has: page.locator(`input[value="${rol}"]`) });
  await expect(fila).toBeVisible();
  const marca = fila.getByTestId("rol-solo-territorio");
  await expect(marca).not.toBeChecked();
  await marca.check();
  await fila.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Rol actualizado").first()).toBeVisible();
  await page.reload();
  await expect(page.locator("li").filter({ has: page.locator(`input[value="${rol}"]`) }).getByTestId("rol-solo-territorio")).toBeChecked();

  // Cuenta con dos tiendas: una con solo la ciudad (el departamento sale solo) y otra con el departamento elegido.
  await page.goto("/cuentas/nueva");
  await page.getByLabel(/Nombre de la cuenta/).fill(unico("Cadena Caribe"));
  await page.locator("#f-industry").selectOption({ label: "Canal Distribución" });
  await page.locator("main").getByRole("button", { name: /^Guardar/ }).click();
  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);
  const cuenta = page.url().split("/cuentas/")[1].split(/[?#]/)[0];
  await page.goto(`/cuentas/${cuenta}?tab=entregas`);
  await page.locator("#dp-new-name").fill("Tienda Rodadero");
  await page.locator("#dp-new-address").fill("Cl 1 # 2-3");
  await page.locator("#dp-new-city").fill("Santa Marta");
  await page.getByRole("button", { name: "Agregar", exact: true }).click();
  await expect(page.getByTestId("punto-entrega").filter({ hasText: "Tienda Rodadero" })).toContainText("Santa Marta, Magdalena");

  await page.getByText("Agregar punto de entrega").click();
  await page.locator("#dp-new-name").fill("Sala Prado");
  await page.locator("#dp-new-address").fill("Cra 54 # 70-10");
  await page.locator("#dp-new-city").fill("Barranquilla");
  await page.locator("#dp-new-department").selectOption({ label: "Atlántico" });
  await page.getByRole("button", { name: "Agregar", exact: true }).click();
  await expect(page.getByTestId("punto-entrega").filter({ hasText: "Sala Prado" })).toContainText("Barranquilla, Atlántico");
});
