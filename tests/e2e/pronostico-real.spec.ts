import { expect, test } from "@playwright/test";
import { sesion } from "./ayuda";

// Pronóstico con lo real de SAP: facturado + pedidos y entregas abiertos + oportunidades abiertas, cada capa con su
// color en una barra de composición y en las barras con la línea del total. En la demostración, el cliente con Código SAP tiene dos
// pedidos abiertos y una entrega sin facturar (de ayer: se facturaría en 3 días, 20 millones sin IVA).

const millones = (texto: string) => Number(texto.replace(/[^\d.]/g, ""));

test("la dirección ve las tres capas del pronóstico real, su suma y las barras con la línea del total", async ({ browser }) => {
  const page = await (await browser.newContext({ storageState: sesion("admin") })).newPage();
  await page.goto("/pronostico?tipo=year");
  const seccion = page.getByRole("region", { name: "Pronóstico con lo real de SAP" });
  await expect(seccion).toBeVisible();
  await expect(seccion.getByText("Lo tuyo")).toHaveCount(0);
  // Misma sala de mando que Indicadores: el pronóstico arriba, sus capas al lado y la gráfica en su propio panel.
  await expect(page.locator(".sala")).toContainText("Sala de mando comercial");
  await expect(page.getByRole("heading", { name: "Pronóstico real · SAP" })).toBeVisible();
  await expect(seccion.getByRole("heading", { name: "De qué está hecho el pronóstico" })).toBeVisible();
  await expect(seccion.getByRole("heading", { name: "Cómo se llega al cierre" })).toBeVisible();
  // Pedidos y entregas abiertos: al menos la entrega sin facturar de la demostración.
  const abiertos = millones(await seccion.getByTestId("real-backlog").innerText());
  expect(abiertos).toBeGreaterThanOrEqual(20);
  await expect(seccion).toContainText("Entregas sin facturar");
  await expect(seccion).toContainText("Fecha de despacho o de entrega más 4 días; en Exterior y en pedidos «Sin POD», la misma fecha.");
  // Lo vencido hace más de 30 días no suma: se lista aparte para revisarlo en SAP.
  const atrasado = seccion.getByTestId("real-atrasado");
  await expect(atrasado).toContainText("Atrasado por revisar");
  await expect(atrasado).toContainText("no suma al pronóstico");
  await atrasado.locator("summary").click();
  await expect(atrasado.getByRole("columnheader", { name: "Días de atraso" })).toBeVisible();
  await expect(atrasado.getByRole("cell", { name: /^Pedido \d+$/ }).first()).toBeVisible();
  await expect(atrasado.getByRole("cell", { name: "OBRAS DEL SUR S.A.S." }).first()).toBeVisible();
  // Oportunidades abiertas de la demostración.
  expect(millones(await seccion.getByTestId("real-opportunities").innerText())).toBeGreaterThan(0);
  // El total es la suma de las tres capas (en millones, con el redondeo de cada cifra).
  const total = millones(await seccion.getByTestId("pronostico-real").innerText());
  const suma = abiertos + millones(await seccion.getByTestId("real-invoiced").innerText()) + millones(await seccion.getByTestId("real-opportunities").innerText());
  expect(Math.abs(total - suma)).toBeLessThan(1.6);
  // Año: una barra por mes con la línea del total; marca «Hoy», responde al teclado y tiene su tabla de datos.
  const curva = seccion.getByRole("group", { name: /Pronóstico mes a mes/ });
  await expect(curva).toBeVisible();
  await expect(curva.getByText("Hoy", { exact: true })).toBeVisible();
  await curva.focus();
  await expect(seccion.getByRole("status")).toContainText("Total del mes");
  await page.keyboard.press("Escape");
  await seccion.getByText("Ver datos en tabla").click();
  await expect(seccion.getByRole("columnheader", { name: "Pedidos y entregas abiertos" })).toBeVisible();
  await expect(seccion.getByRole("columnheader", { name: "Mes", exact: true })).toBeVisible();
  // Composición del pronóstico por corte: el cliente de SAP de la demostración es un constructor de Antioquia, y sus
  // pedidos traen segmento. Las pestañas cambian el corte sin salir de la página.
  const composicion = page.getByRole("region", { name: "Composición del pronóstico" });
  await expect(composicion.getByRole("link", { name: "Zona", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(composicion.getByRole("cell", { name: "ANTIOQUIA", exact: true })).toBeVisible();
  await expect(composicion.getByRole("columnheader", { name: "Participación" })).toBeVisible();
  // La flecha de una fila la abre en sus clientes, con las mismas tres capas.
  // La hoja de zona no se abre en clientes.
  await expect(composicion.getByRole("button", { name: "ANTIOQUIA" })).toHaveCount(0);
  // Las hojas cambian sin volver a pedir la página: los datos de todas llegaron juntos; la dirección sí cambia.
  let pedidas = 0;
  const cuenta = (r: { url(): string }) => { if (r.url().includes("/pronostico")) pedidas += 1; };
  page.on("request", cuenta);
  await composicion.getByRole("link", { name: "Canal", exact: true }).click();
  await expect(composicion.getByRole("link", { name: "Canal", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page).toHaveURL(/corte=canal/);
  expect(pedidas).toBe(0);
  page.off("request", cuenta);
  await expect(composicion.getByRole("cell", { name: "Canal Constructores", exact: true })).toBeVisible();
  // Cada canal se abre en mercado nacional e internacional, no en clientes.
  await composicion.getByRole("button", { name: "Canal Constructores" }).click();
  await expect(composicion.getByTestId("mercado-del-corte").filter({ hasText: /^Nacional/ })).toBeVisible();
  await expect(composicion.getByTestId("cliente-del-corte")).toHaveCount(0);
  await composicion.getByRole("link", { name: "Subgrupo o segmento" }).click();
  await expect(composicion.getByRole("cell", { name: "Vivienda No VIS", exact: true })).toBeVisible();
  await expect(composicion).not.toContainText("Constructores ·");
  await expect(composicion).toContainText("Los constructores del mercado nacional van por el segmento del pedido o de la venta");
  await composicion.getByRole("link", { name: "Vendedor", exact: true }).click();
  await expect(composicion.getByRole("cell", { name: "VENDEDOR DEMO", exact: true })).toBeVisible();
  // El vendedor se abre en sus clientes, y los filtros de mercado y canal aplican a la hoja y a sus clientes.
  await composicion.getByRole("button", { name: "VENDEDOR DEMO" }).click();
  await expect(composicion.getByTestId("cliente-del-corte").filter({ hasText: "CONSTRUCTORA ALTOS DEL VALLE" })).toBeVisible();
  await composicion.getByRole("button", { name: "VENDEDOR DEMO" }).click();
  await expect(composicion.getByTestId("cliente-del-corte")).toHaveCount(0);
  await page.getByTestId("filtros-pronostico").getByLabel("Canal", { exact: true }).selectOption("Canal Constructores");
  await expect(page).toHaveURL(/canal=Canal/);
  await expect(composicion.getByRole("cell", { name: "VENDEDOR DEMO", exact: true })).toBeVisible();
  await page.getByTestId("filtros-pronostico").getByLabel("Mercado", { exact: true }).selectOption("internacional");
  await expect(page).toHaveURL(/mercado=internacional/);
  await expect(composicion.getByRole("cell", { name: "VENDEDOR DEMO", exact: true })).toHaveCount(0);
  await page.getByTestId("filtros-pronostico").getByLabel("Mercado", { exact: true }).selectOption("");
  await expect(page).not.toHaveURL(/mercado=/);
  await page.getByTestId("filtros-pronostico").getByLabel("Canal", { exact: true }).selectOption("");
  await expect(page).not.toHaveURL(/canal=|mercado=/);
  await composicion.getByRole("link", { name: "País", exact: true }).click();
  await expect(composicion).toContainText("Solo el mercado internacional");
  // Mes: barras acumuladas por semana, y la última termina en el pronóstico del periodo.
  await page.goto("/pronostico?tipo=month");
  const semanas = page.getByRole("region", { name: "Pronóstico con lo real de SAP" });
  const barras = semanas.getByRole("group", { name: /Pronóstico acumulado por semana/ });
  await expect(barras).toBeVisible();
  await barras.focus();
  await expect(semanas.getByRole("status")).toContainText("Acumulado");
  await page.keyboard.press("Escape");
  await semanas.getByText("Ver datos en tabla").click();
  await expect(semanas.getByRole("columnheader", { name: "Semana", exact: true })).toBeVisible();
  // Las cifras por asesor de las oportunidades siguen debajo.
  await expect(page.getByRole("heading", { name: "Oportunidades del CRM por categoría y asesor" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Tendencia del pronóstico" })).toBeVisible();
  await page.context().close();
});

test("una asesora ve solo lo suyo", async ({ browser }) => {
  const page = await (await browser.newContext({ storageState: sesion("asesora") })).newPage();
  await page.goto("/pronostico?tipo=year");
  const seccion = page.getByRole("region", { name: "Pronóstico con lo real de SAP" });
  await expect(seccion).toBeVisible();
  await expect(seccion.getByText("Lo tuyo")).toBeVisible();
  await page.context().close();
});

test("al tocar una fila de un tablero toda la página queda filtrada, y otro toque quita el filtro", async ({ browser }) => {
  const page = await (await browser.newContext({ storageState: sesion("admin") })).newPage();
  await page.goto("/pronostico?tipo=year");
  const seccion = page.getByRole("region", { name: "Pronóstico con lo real de SAP" });
  const titular = async () => millones(await seccion.getByTestId("pronostico-real").innerText());
  await expect(seccion.getByTestId("pronostico-real")).toBeVisible();
  const total = await titular();
  const zonas = page.getByTestId("tableros-pronostico").getByRole("region", { name: "Pronóstico por zona" });
  const filas = await zonas.getByRole("button").count();
  expect(filas).toBeGreaterThan(1);
  const antioquia = zonas.getByRole("button", { name: /ANTIOQUIA/ });
  await antioquia.click();
  await expect(page).toHaveURL(/zona=ANTIOQUIA/);
  await expect(antioquia).toHaveAttribute("aria-pressed", "true");
  // El titular, las capas y la gráfica pasan a ser solo los de esa zona; el tablero tocado conserva sus filas.
  await expect.poll(titular).toBeLessThan(total);
  await expect(zonas.getByRole("button")).toHaveCount(filas);
  await expect(page.getByTestId("filtros-pronostico")).toContainText("ANTIOQUIA");
  // La tabla de composición muestra solo la zona elegida, y los demás tableros solo lo de esa zona.
  const composicion = page.getByRole("region", { name: "Composición del pronóstico" });
  await expect(composicion.getByRole("cell", { name: "ANTIOQUIA", exact: true })).toBeVisible();
  await expect(composicion.getByRole("cell", { name: "Sin zona", exact: true })).toHaveCount(0);
  // Con filtros no se compara contra la meta, que es del total.
  await expect(seccion.getByRole("meter")).toHaveCount(0);
  await antioquia.click();
  await expect(page).not.toHaveURL(/zona=/);
  await expect.poll(titular).toBe(total);
});
