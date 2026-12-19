import { expect, test } from "@playwright/test";
import { sesion } from "./ayuda";

test.use({ storageState: sesion("admin") });

// Visitas por enfoque: la meta se define en Metas (mes) y lo hecho se ve en Metas y en Indicadores.
test("visitas por enfoque: se define la meta del mes y la visita registrada cuenta en su línea y en el total", async ({ page }) => {
  // Una visita con enfoque en Baños, desde el formulario completo.
  await page.goto("/actividades/nueva?tipo=visit");
  await page.locator('input[name="focus_lines"][value="Baños"]').check();
  await page.locator("#f-account_id").fill("a");
  await page.locator('ul[role="listbox"] [role="option"]').first().click();
  await page.getByRole("button", { name: "Guardar actividad" }).click();
  await expect(page).toHaveURL(/\/actividades(\/|\?|$)/);

  // Metas del mes: total 10 y Baños 4 para cada asesor que se puede definir.
  await page.goto("/metas?definir=visitas");
  const form = page.locator("#definir-visitas");
  await expect(form).toBeVisible();
  const totals = form.locator('input[name^="v:"][name$=":0"]');
  const count = await totals.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i += 1) {
    await totals.nth(i).fill("10");
    await form.locator('input[name^="v:"][name$=":1"]').nth(i).fill("4");
  }
  await form.getByRole("button", { name: "Guardar metas de visitas" }).click();
  await expect(form.getByText(/meta\(s\) guardada\(s\)/)).toBeVisible();

  // La tarjeta: total contra la meta del equipo (suma de asesores) y Baños con su meta.
  await page.goto("/metas");
  const card = page.getByTestId("visitas-enfoque");
  await expect(card.getByTestId("visitas-total")).toContainText(`de ${count * 10} visitas`);
  const banos = card.getByTestId("visitas-linea").filter({ hasText: "Baños" });
  await expect(banos).toContainText(`/ ${count * 4}`);
  expect(Number((await banos.locator(".num").innerText()).split("/")[0])).toBeGreaterThanOrEqual(1);
  await expect(page.getByTestId("visitas-por-asesor")).toBeVisible();

  // En trimestre no se definen (suman los meses), pero sí se leen.
  await page.goto("/metas?tipo=quarter&definir=visitas");
  await expect(page.locator("#definir-visitas")).toContainText("se definen mes a mes");
  await expect(page.getByTestId("visitas-total")).toContainText("visitas");

  // Indicadores muestra la misma tarjeta.
  await page.goto("/indicadores?periodo=this_month");
  await expect(page.getByTestId("visitas-enfoque").getByTestId("visitas-linea").filter({ hasText: "Baños" })).toContainText(`/ ${count * 4}`);
});
