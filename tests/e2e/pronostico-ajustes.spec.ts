import { expect, test } from "@playwright/test";
import { sesion } from "./ayuda";

// Ajustes de fecha: planeación avisa que un pedido de un mes siguiente se despacha antes, y la fecha en SAP no cambia.
// Un administrador elige en el CRM el mes en que debe contar. La demostración siempre tiene pedidos abiertos a más de
// un mes de distancia.

test("un administrador adelanta un pedido al mes en curso, el pronóstico lo muestra y lo puede devolver", async ({ browser }) => {
  const page = await (await browser.newContext({ storageState: sesion("admin") })).newPage();
  await page.goto("/pronostico?tipo=month");
  const real = page.getByRole("region", { name: "Pronóstico con lo real de SAP" });
  await expect(real.getByTestId("real-ajustes")).toContainText("Ningún pedido movido a este periodo.");
  await real.getByRole("link", { name: "Revisar pedidos de los meses siguientes" }).click();
  await expect(page.getByRole("heading", { name: "Ajustes de fecha" })).toBeVisible();
  await expect(page.getByTestId("adelantado-mes")).toHaveText("$0");

  const lista = page.getByRole("region", { name: "Pedidos de los meses siguientes" });
  // Los controles de cada fila responden cuando la página termina de cargar.
  await page.waitForLoadState("networkidle");
  const fila = lista.getByRole("listitem").first();
  const nombre = (await fila.getAttribute("aria-label"))!;
  await expect(fila).toContainText("Según SAP");
  // La primera opción después de «Según SAP» es el mes en curso.
  await fila.getByRole("combobox", { name: /Contar en/ }).selectOption({ index: 1 });
  await fila.getByRole("textbox", { name: /Razón/ }).fill("Planeación confirma despacho este mes");
  await fila.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Ajuste guardado")).toBeVisible();

  // Queda marcado, con quién lo hizo, y suma en «Adelantado a» el mes en curso.
  await page.reload();
  const ajustada = lista.getByRole("listitem", { name: nombre });
  await expect(ajustada.getByText("Ajustado", { exact: true })).toBeVisible();
  await expect(ajustada).toContainText("Ajustado por");
  await expect(page.getByTestId("adelantado-mes")).not.toHaveText("$0");
  // El filtro deja solo los ajustados.
  await lista.getByRole("checkbox", { name: "Solo ajustados" }).check();
  await expect(lista.getByRole("listitem")).toHaveCount(1);

  // En Pronóstico se ve cuánto del mes es decisión comercial.
  await page.goto("/pronostico?tipo=month");
  await expect(real.getByTestId("real-ajustes")).toContainText("traídos a este periodo por decisión comercial");
  await expect(real.getByTestId("real-ajustes")).toContainText("1 pedido");

  // Devolverlo a la fecha de SAP.
  await page.goto("/pronostico/ajustes");
  await page.waitForLoadState("networkidle");
  const otraVez = lista.getByRole("listitem", { name: nombre });
  await otraVez.getByRole("combobox", { name: /Contar en/ }).selectOption({ index: 0 });
  await otraVez.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Ajuste eliminado")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("adelantado-mes")).toHaveText("$0");
  await page.context().close();
});

test("una asesora ve la lista pero no puede ajustar fechas", async ({ browser }) => {
  const page = await (await browser.newContext({ storageState: sesion("asesora") })).newPage();
  await page.goto("/pronostico/ajustes");
  await expect(page.getByRole("heading", { name: "Ajustes de fecha" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: /Contar en/ })).toHaveCount(0);
  await page.context().close();
});
