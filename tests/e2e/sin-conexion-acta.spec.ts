import { expect, test, type Page } from "@playwright/test";
import { sesion, unico } from "./ayuda";

// Modo Offline: el acta de una reunión llevada sin señal. El asesor inicia la reunión, escribe el acta y la termina
// en el teléfono; queda en la bandeja de salida y, al volver la conexión, el CRM completa la reunión y crea las tareas.
//
// Como en las demás pruebas sin conexión, la red se corta con la pantalla ya abierta (ver sin-conexion.spec.ts).

const BASE = "firplak-crm-sin-conexion";

type Envio = { id: string; userId: string; kind: string; title: string; status: string; values: Record<string, string>; dependsOn?: string | null; minutes?: { objective: string; commitments: { description: string }[] } };

const bandeja = (page: Page) =>
  page.evaluate((base) => new Promise<Envio[]>((resolve, reject) => {
    const abrir = indexedDB.open(base);
    abrir.onerror = () => reject(abrir.error);
    abrir.onsuccess = () => {
      const db = abrir.result;
      const tx = db.transaction("salida", "readonly");
      const todos = tx.objectStore("salida").getAll();
      tx.oncomplete = () => {
        db.close();
        resolve((todos.result as (Envio & { createdAt: number })[]).sort((a, b) => a.createdAt - b.createdAt));
      };
      tx.onerror = () => reject(tx.error);
    };
  }), BASE);

const tarjeta = (page: Page) => page.getByRole("region", { name: "Consulta sin señal" });
const panel = (page: Page) => page.locator("#panel-sin-conexion");
/** Fecha y hora de Colombia, como la escribe un campo de fecha y hora, corrida `minutos`. */
const hora = (minutos = 0) => new Date(Date.now() - 5 * 3600000 + minutos * 60000).toISOString().slice(0, 16);
const dia = (dias = 0) => new Date(Date.now() - 5 * 3600000 + dias * 86400000).toISOString().slice(0, 10);

async function descargar(page: Page) {
  await tarjeta(page).getByRole("button", { name: /^(Preparar la semana|Actualizar)$/ }).click();
  await expect(tarjeta(page).getByText(/^Descargado hoy, /)).toBeVisible();
}

async function nuevaReunion(page: Page, asunto: string, cliente?: string) {
  await page.getByRole("tab", { name: /Agenda/ }).click();
  await panel(page).getByRole("button", { name: "Registrar actividad" }).click();
  // En el celular el título va en la barra de arriba: se espera el formulario por sus pestañas.
  await page.getByRole("tab", { name: "Reunión" }).click();
  await page.getByLabel("Asunto").fill(asunto);
  if (cliente) {
    await page.locator("#sa-account").fill(cliente);
    await page.locator("#sa-account").press("Enter");
  }
  await page.locator("#sa-start").fill(hora(5));
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(panel(page).getByText(asunto).first()).toBeVisible();
}

const boton = (page: Page, accion: string, asunto: string) => page.getByRole("button", { name: `${accion}: ${asunto}` });

test.use({ storageState: sesion("asesora") });

test("sin señal se inicia una reunión del CRM, se lleva el acta y al volver la conexión queda completada con sus tareas", async ({ page, context }) => {
  const asunto = unico("Comité sin señal");
  const tarea = unico("Enviar muestras");
  await page.goto("/sin-conexion");
  await descargar(page);

  // Una reunión que ya está en el CRM (con señal se envía de inmediato) y viene en la descarga siguiente.
  await nuevaReunion(page, asunto, "Almacenes Casa Viva");
  await expect.poll(async () => (await bandeja(page)).find((e) => e.title === asunto)?.status).toBe("sent");
  await descargar(page);
  await page.getByRole("tab", { name: /Agenda/ }).click();
  // Ya descargada, se maneja desde su fila: un solo botón para iniciarla.
  await expect(boton(page, "Iniciar reunión", asunto)).toHaveCount(1);

  await context.setOffline(true);
  await expect(page.getByText("Sin señal", { exact: true })).toBeVisible();

  await boton(page, "Iniciar reunión", asunto).click();
  const acta = page.getByTestId("acta-sin-senal");
  await expect(acta).toBeVisible();
  // Sin objetivo no termina.
  await page.getByTestId("acta-terminar").click();
  await expect(acta.getByText("Escribe el objetivo de la reunión antes de terminarla.")).toBeVisible();
  await page.getByLabel("Objetivo de la reunión").fill("Revisar el pedido del trimestre");
  await page.getByLabel("Lo que se habló").fill("Piden muestras de la línea nueva.");
  // Lo escrito queda en el dispositivo sin tocar nada más.
  await expect(page.getByTestId("acta-guardado")).toHaveText(/Guardado en este dispositivo/);
  await expect.poll(async () => (await bandeja(page)).find((e) => e.kind === "minutes")?.minutes?.objective).toBe("Revisar el pedido del trimestre");

  // Se sale y se vuelve: la reunión sigue en curso con lo escrito; no se envía mientras no se termine.
  await page.goBack();
  await expect(boton(page, "Seguir con el acta", asunto)).toBeVisible();
  await expect(boton(page, "Completar", asunto)).toHaveCount(0);
  await page.getByRole("tab", { name: /Envíos/ }).click();
  await expect(panel(page).getByText(/Acta en curso/)).toBeVisible();
  await expect(panel(page).getByRole("button", { name: "Enviar ahora" })).toHaveCount(0);
  await page.getByRole("tab", { name: /Agenda/ }).click();
  await boton(page, "Seguir con el acta", asunto).click();
  await expect(page.getByLabel("Objetivo de la reunión")).toHaveValue("Revisar el pedido del trimestre");

  // Compromisos: sin fecha no termina; los renglones crecen solos.
  await page.getByLabel("Compromiso 1").fill(tarea);
  await page.getByLabel("Compromiso 2").fill("Confirmar cantidades");
  await expect(page.getByLabel("Compromiso 3")).toBeVisible();
  await acta.getByLabel("Responsable").nth(1).selectOption("customer");
  await page.getByTestId("acta-terminar").click();
  await expect(acta.getByText("Cada compromiso necesita su fecha.")).toBeVisible();
  await acta.getByLabel("Fecha de compromiso").nth(0).fill(dia(5));
  await acta.getByLabel("Fecha de compromiso").nth(1).fill(dia(7));
  await page.getByTestId("acta-terminar").click();

  // Terminada: la reunión se ve completada y sin enviar; el acta espera en Envíos.
  const fila = panel(page).getByRole("listitem").filter({ has: boton(page, "Editar acta", asunto) });
  await expect(fila.getByText("Completada", { exact: true })).toBeVisible();
  await expect(fila.getByText("Sin enviar", { exact: true })).toBeVisible();
  const [pendiente] = (await bandeja(page)).filter((e) => e.kind === "minutes");
  expect(pendiente).toMatchObject({ title: asunto, status: "pending" });
  expect(pendiente.values.draft).toBeUndefined();
  expect(pendiente.values.finished_at >= pendiente.values.started_at).toBe(true);
  const actividad = pendiente.values.activity_id;

  // Vuelve la señal: llega sola.
  await context.setOffline(false);
  await expect.poll(async () => (await bandeja(page)).find((e) => e.kind === "minutes")?.status).toBe("sent");

  // En el CRM: la reunión completada, su acta, la tarea nuestra y el seguimiento a lo del cliente.
  await page.goto(`/actividades/${actividad}/acta`);
  const principal = page.locator("main");
  await expect(principal.getByText("Revisar el pedido del trimestre").first()).toBeVisible();
  await expect(principal.getByText(tarea).first()).toBeVisible();
  await expect(principal.getByText("Confirmar cantidades").first()).toBeVisible();
  await expect(page.getByTestId("acta-editor")).toHaveCount(0);
  await page.goto(`/actividades?q=${encodeURIComponent(tarea)}`);
  await expect(principal.getByText(tarea).first()).toBeVisible();

  // Reenviar el mismo envío no crea nada dos veces; un acta en curso o a nombre de otra persona no entra.
  const enviar = (cuerpo: Record<string, unknown>) => page.request.post("/api/sin-conexion/enviar", { data: cuerpo });
  const cuerpo = { id: pendiente.id, userId: pendiente.userId, kind: "minutes", values: pendiente.values, minutes: pendiente.minutes };
  expect(await (await enviar(cuerpo)).json()).toMatchObject({ status: "sent" });
  await page.goto(`/actividades?q=${encodeURIComponent(tarea)}`);
  await expect(principal.getByRole("link", { name: tarea })).toHaveCount(1);
  expect(await (await enviar({ ...cuerpo, id: crypto.randomUUID() })).json()).toMatchObject({ status: "rejected", reason: "Esta reunión ya está completada en el CRM." });
  expect((await enviar({ ...cuerpo, values: { ...pendiente.values, draft: "true" } })).status()).toBe(400);
  expect((await enviar({ ...cuerpo, userId: crypto.randomUUID() })).status()).toBe(403);
});

test("en el celular, una reunión registrada sin señal lleva su acta y sale después de ella", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const asunto = unico("Visita de obra sin red");
  await page.goto("/sin-conexion");
  await descargar(page);
  await context.setOffline(true);
  await expect(page.getByText("Sin señal", { exact: true })).toBeVisible();

  await nuevaReunion(page, asunto);
  await boton(page, "Iniciar reunión", asunto).click();
  await expect(page.getByTestId("acta-sin-senal")).toBeVisible();
  await page.getByLabel("Objetivo de la reunión").fill("Recorrer la obra");
  // El botón de terminar queda a la mano y la pantalla no se desborda a lo ancho.
  const terminar = page.getByTestId("acta-terminar");
  await expect(terminar).toBeInViewport();
  expect((await terminar.boundingBox())!.height).toBeGreaterThanOrEqual(40);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByTestId("acta-presencial").uncheck();
  await terminar.click();

  const envios = await bandeja(page);
  const reunion = envios.find((e) => e.kind === "activity" && e.title === asunto)!;
  const acta = envios.find((e) => e.kind === "minutes")!;
  expect(acta).toMatchObject({ status: "pending", dependsOn: reunion.id });
  expect(acta.values.activity_id).toBe(reunion.id);

  await context.setOffline(false);
  await expect.poll(async () => (await bandeja(page)).filter((e) => e.title === asunto).map((e) => e.status), { timeout: 20_000 }).toEqual(["sent", "sent"]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/actividades/${reunion.id}/acta`);
  await expect(page.locator("main").getByText("Recorrer la obra").first()).toBeVisible();
  await expect(page.getByTestId("acta-editor")).toHaveCount(0);
});
