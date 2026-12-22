import { expect, test } from "@playwright/test";
import { sesion, unico } from "./ayuda";

test.use({ storageState: sesion("asesora") });

// Una asesora veía en una tarea los campos de reunión y llamada; puso un fin anterior al inicio y la base
// respondió con un error técnico en inglés.
test("el formulario de actividad muestra solo los campos del tipo y avisa en español si el fin queda antes del inicio", async ({ page }) => {
  await page.goto("/actividades/nueva");
  const tipo = page.locator("#f-activity_type");
  const inicio = page.locator('input[name="start_at"]'), fin = page.locator('input[name="end_at"]');

  // Tarea: sin inicio, fin, enfoque ni resultado de la llamada.
  await tipo.selectOption("task");
  await expect(page.locator("#f-due_date")).toBeVisible();
  await expect(inicio).toHaveCount(0);
  await expect(fin).toHaveCount(0);
  await expect(page.locator('input[name="focus_lines"]')).toHaveCount(0);
  await expect(page.locator('[name="call_result"]')).toHaveCount(0);

  // Llamada: su resultado, sin enfoque.
  await tipo.selectOption("call");
  await expect(page.locator('[name="call_result"]')).toBeVisible();
  await expect(page.locator('input[name="focus_lines"]')).toHaveCount(0);

  // Reunión: inicio, fin y enfoque. Con el fin antes del inicio no guarda y lo dice en el campo.
  await tipo.selectOption("meeting");
  await expect(page.locator('input[name="focus_lines"]').first()).toBeVisible();
  await page.locator("#f-subject").fill(unico("Reunión de seguimiento"));
  await inicio.fill("2027-01-15T11:00");
  await fin.fill("2027-01-15T07:00");
  await page.getByRole("button", { name: "Guardar actividad" }).click();
  await expect(page.getByText("El fin no puede ser anterior al inicio")).toBeVisible();
  await expect(page.getByText(/violates check constraint/)).toHaveCount(0);

  // Corregido, guarda.
  await fin.fill("2027-01-15T12:00");
  await page.getByRole("button", { name: "Guardar actividad" }).click();
  await expect(page).toHaveURL(/\/actividades(\/|\?|$)/);
  await expect(page.getByText("El fin no puede ser anterior al inicio")).toHaveCount(0);
});
