import { expect, test } from "@playwright/test";
import { sesion } from "./ayuda";

// Un pipeline no se queda sin etapa de tipo Ganada: sin ella, una cotización aceptada no cierra la oportunidad.

test.use({ storageState: sesion("admin") });

test("Configuración no deja cambiar de tipo la única etapa Ganada de un pipeline", async ({ page }) => {
  await page.goto("/configuracion/pipelines");
  await expect(page.getByTestId("sin-etapa-ganada")).toHaveCount(0);
  // La etapa «Ganada» del primer pipeline: se intenta dejar como Abierta. La fila se ubica por el nombre de la
  // etapa (no por el tipo elegido), para que siga siendo la misma después de cambiar el selector.
  const fila = page.getByRole("listitem").filter({ has: page.locator('input[name="name"][value="Ganada"]') }).first();
  const tipo = fila.locator('select[name="category"]');
  await expect(tipo).toHaveValue("won");
  await tipo.selectOption("open");
  await fila.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText(/se quedaría sin etapa de tipo Ganada/)).toBeVisible();
  // Sigue siendo Ganada al recargar.
  await page.reload();
  await expect(page.getByTestId("sin-etapa-ganada")).toHaveCount(0);
});
