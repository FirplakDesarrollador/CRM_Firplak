import { expect, test, type Page } from "@playwright/test";
import { sesion, unico } from "./ayuda";

// Acta de reunión: el asesor inicia la reunión programada, escribe objetivo y compromisos (renglones que crecen,
// guardado automático) y al terminar la reunión queda completada, nacen las tareas enlazadas y la visita.

test.use({ storageState: sesion("admin") });

const guardar = (page: Page) => page.locator("main").getByRole("button", { name: /^Guardar/ }).click();

test("una reunión se inicia, se lleva el acta y al terminar crea las tareas y la visita", async ({ page }) => {
  const cuenta = unico("Constructora Acta");
  await page.goto("/cuentas/nueva");
  await page.getByLabel(/Nombre de la cuenta/).fill(cuenta);
  await page.locator("#f-industry").selectOption({ label: "Canal Constructores" });
  await guardar(page);
  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);
  const cuentaId = page.url().split("/cuentas/")[1].split(/[?#]/)[0];

  const apellido = unico("Asistente");
  await page.goto(`/contactos/nuevo?account=${cuentaId}`);
  await page.waitForLoadState("networkidle");
  await page.getByLabel(/Apellidos/).fill(apellido);
  await guardar(page);
  await expect(page.locator("main").getByRole("link", { name: new RegExp(apellido, "i") }).first()).toBeVisible();

  // La reunión programada, como siempre.
  const asunto = unico("Comité de obra");
  await page.goto("/actividades/nueva?tipo=meeting");
  await page.waitForLoadState("networkidle");
  await page.getByLabel(/Asunto/).fill(asunto);
  await page.getByRole("combobox", { name: "Cuenta" }).click();
  await page.getByRole("combobox", { name: "Cuenta" }).pressSequentially(cuenta.slice(0, 22), { delay: 20 });
  await page.getByRole("option", { name: new RegExp(cuenta, "i") }).click();
  await guardar(page);
  await expect(page).toHaveURL(/\/actividades\/[0-9a-f-]{36}$/);
  const reunion = page.url();

  // Iniciar: queda en curso y abre el acta, con dos renglones de compromisos.
  await page.waitForLoadState("networkidle");
  await page.getByTestId("reunion-iniciar").filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/acta$/);
  await expect(page.getByTestId("acta-en-curso")).toBeVisible();
  await expect(page.getByTestId("acta-compromiso")).toHaveCount(2);

  // «Reunidos ahora» en la agenda.
  await page.goto("/actividades");
  await expect(page.getByTestId("reunidos-ahora")).toContainText(new RegExp(cuenta, "i"));
  await page.goto(`${reunion}/acta`);
  await page.waitForLoadState("networkidle");

  // Sin objetivo no termina.
  await page.getByTestId("acta-terminar").click();
  await expect(page.getByText("Escribe el objetivo de la reunión antes de terminarla.")).toBeVisible();

  await page.getByLabel("Objetivo de la reunión").fill("Definir acabados de la torre 2");
  await page.getByLabel(new RegExp(apellido, "i")).check();
  // Los renglones crecen: al llenar el segundo aparece el tercero.
  await page.getByLabel("Compromiso 1").fill("Enviar muestras");
  await page.getByLabel("Compromiso 2").fill("Entregar planos");
  await expect(page.getByTestId("acta-compromiso")).toHaveCount(3);
  // Un compromiso sin fecha no deja terminar.
  await page.getByTestId("acta-terminar").click();
  await expect(page.getByText("Cada compromiso necesita su fecha.")).toBeVisible();
  const fechas = page.getByLabel("Fecha de compromiso");
  await fechas.nth(0).fill("2027-06-10");
  await fechas.nth(1).fill("2027-06-15");
  await page.getByLabel("Responsable").nth(1).selectOption("customer");

  // Se guarda solo, y al volver sigue lo escrito.
  await expect(page.getByTestId("acta-guardado")).toContainText("Guardado", { timeout: 10000 });
  await page.reload();
  await expect(page.getByLabel("Compromiso 2")).toHaveValue("Entregar planos");
  await expect(page.getByLabel("Objetivo de la reunión")).toHaveValue("Definir acabados de la torre 2");

  await page.waitForLoadState("networkidle");
  await page.getByTestId("acta-terminar").click();
  await expect(page.getByTestId("acta-vista")).toBeVisible();
  await expect(page.getByTestId("acta-cumplidos")).toContainText("0 de 2");
  await expect(page.getByTestId("acta-item")).toHaveCount(2);
  await expect(page.getByTestId("acta-visita")).toBeVisible();

  // El cliente cumple el suyo.
  await page.getByRole("checkbox", { name: "Entregar planos" }).click();
  await expect(page.getByTestId("acta-cumplidos")).toContainText("1 de 2");

  // La tarea nació enlazada a la reunión; al completarla, el acta queda cumplida.
  await page.getByRole("link", { name: "Enviar muestras" }).click();
  await expect(page).toHaveURL(/\/actividades\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("actividad-de-reunion")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.getByTestId("actividad-estado").filter({ visible: true }).first().click();
  await expect(page.locator("main .badge-success").first()).toBeVisible();

  // La reunión quedó completada y ya no se inicia; la cuenta la muestra en «Reuniones».
  await page.goto(reunion);
  await expect(page.locator("main").getByText("Completada").first()).toBeVisible();
  await expect(page.getByTestId("reunion-iniciar")).toHaveCount(0);
  await expect(page.getByTestId("acta-ver").first()).toBeAttached();
  await page.goto(`/cuentas/${cuentaId}?tab=reuniones`);
  const tarjeta = page.getByTestId("reuniones").locator("li", { hasText: asunto });
  await expect(tarjeta).toContainText("Definir acabados de la torre 2");
  await expect(tarjeta.getByTestId("acta-cumplidos")).toContainText("2 de 2");
  // Y ya no figura como reunida.
  await page.goto("/actividades");
  await expect(page.getByTestId("reunidos-ahora").getByText(new RegExp(cuenta, "i"))).toHaveCount(0);
});

test("en el celular el acta se escribe con campos grandes y el botón de terminar a la mano", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const asunto = unico("Reunión móvil");
  await page.goto("/actividades/nueva?tipo=meeting");
  await page.waitForLoadState("networkidle");
  await page.getByLabel(/Asunto/).fill(asunto);
  await guardar(page);
  await expect(page).toHaveURL(/\/actividades\/[0-9a-f-]{36}$/);
  await page.waitForLoadState("networkidle");
  await page.getByTestId("reunion-iniciar").filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/acta$/);
  await page.getByLabel("Compromiso 1").fill("Llamar al residente");
  const fecha = page.getByLabel("Fecha de compromiso");
  expect((await fecha.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const boton = page.getByTestId("acta-terminar");
  await expect(boton).toBeInViewport();
  expect((await boton.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
