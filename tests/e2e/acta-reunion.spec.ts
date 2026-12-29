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

  // Una obra abierta de la cuenta, para ligarle un compromiso.
  const obra = unico("Torre Acta");
  await page.goto(`/oportunidades/nueva?account=${cuentaId}`);
  await page.waitForLoadState("networkidle");
  await page.getByLabel(/Nombre de la oportunidad/).fill(obra);
  await page.getByLabel(/Valor/).first().fill("50000000");
  if (await page.locator("#f-delivery_city").count()) await page.locator("#f-delivery_city").fill("Medellín");
  if (await page.locator("#f-delivery_address").count()) await page.locator("#f-delivery_address").fill("Cra 43A # 1-50");
  await guardar(page);
  await expect(page).toHaveURL(/\/oportunidades\/[0-9a-f-]{36}/);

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

  // Llegada la hora (la reunión quedó para hoy a las 9:00), el botón flotante sale en cualquier pantalla: se inicia
  // desde Inicio. Queda en curso y abre el acta, con dos renglones de compromisos.
  await page.goto("/inicio");
  const flotante = page.getByTestId("reunion-flotante").filter({ hasText: new RegExp(cuenta, "i") });
  await expect(flotante).toBeVisible();
  await page.waitForLoadState("networkidle");
  await flotante.getByTestId("flotante-iniciar").click();
  await expect(page).toHaveURL(/\/acta$/);
  await expect(page.getByTestId("acta-en-curso")).toBeVisible();
  await expect(page.getByTestId("acta-compromiso")).toHaveCount(2);

  // «Reunidos ahora» en la agenda.
  await page.goto("/actividades");
  await expect(page.getByTestId("reunidos-ahora")).toContainText(new RegExp(cuenta, "i"));
  // En curso, el flotante lleva de vuelta al acta.
  await expect(page.getByTestId("flotante-seguir")).toBeVisible();
  await page.goto(`${reunion}/acta`);
  await page.waitForLoadState("networkidle");

  // Sin objetivo no termina.
  await page.getByTestId("acta-terminar").click();
  await expect(page.getByText("Escribe el objetivo de la reunión antes de terminarla.")).toBeVisible();

  await page.getByLabel("Objetivo de la reunión").fill("Definir acabados de la torre 2");
  // Asistentes: se buscan en una lista desplegable y quedan como fichas.
  await page.getByRole("combobox", { name: "Agregar asistente" }).pressSequentially(apellido.slice(0, 12), { delay: 15 });
  await page.getByRole("option", { name: new RegExp(apellido, "i") }).click();
  await expect(page.getByTestId("acta-asistentes")).toContainText(new RegExp(apellido, "i"));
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
  // La obra también se busca escribiendo.
  await page.getByRole("combobox", { name: "Obra" }).first().click();
  await page.getByRole("combobox", { name: "Obra" }).first().pressSequentially("torre ac", { delay: 15 });
  const obras = page.getByTestId("acta-obra").first().getByRole("option");
  await expect(obras).toHaveCount(1);
  await obras.first().click();
  await expect(page.getByRole("combobox", { name: "Obra" }).first()).toHaveAttribute("placeholder", new RegExp(obra, "i"));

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
  await expect(page.getByTestId("acta-item").first().getByRole("link", { name: new RegExp(obra, "i") })).toBeVisible();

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
  await expect(page.getByTestId("acta-guardado")).toContainText("Guardado", { timeout: 10000 });
  // El aviso de la reunión va en el flujo de la página: no tapa la barra de pestañas ni el contenido.
  await page.goto("/inicio");
  const aviso = page.getByTestId("reunion-flotante");
  await expect(aviso).toBeVisible();
  expect(await aviso.evaluate((el) => getComputedStyle(el).position)).toBe("static");
  // Se termina para no dejarla en curso.
  await page.getByTestId("flotante-seguir").click();
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Objetivo de la reunión").fill("Prueba en el celular");
  await page.getByLabel("Fecha de compromiso").fill("2027-06-10");
  await page.getByTestId("acta-terminar").click();
  await expect(page.getByTestId("acta-vista")).toBeVisible();
  await page.goto("/inicio");
  await expect(page.getByTestId("reunion-flotante")).toHaveCount(0);
});
