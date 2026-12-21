import { expect, test } from "@playwright/test";
import { sesion } from "./ayuda";

// Pronóstico con lo real de SAP: facturado + pedidos y entregas abiertos + oportunidades abiertas, cada capa con su
// color en una barra de composición y en las barras con la línea del total. En la demostración, el cliente con Código SAP tiene dos
// pedidos abiertos y una entrega sin facturar (de ayer: se facturaría en 3 días, 20 millones sin IVA).

const millones = (texto: string) => Number(texto.replace(/[^\d.]/g, ""));

// Clic real dentro de una tajada: el centro de su caja cae en el hueco de la rueda cuando la tajada pasa de la mitad.
async function tocarTajada(page: import("@playwright/test").Page, tajada: import("@playwright/test").Locator) {
  await tajada.scrollIntoViewIfNeeded();
  const buscar = () => tajada.locator("path").first().evaluate((el) => {
    const forma = el as SVGGeometryElement;
    const caja = forma.getBBox();
    const matriz = forma.getScreenCTM()!;
    for (let i = 1; i < 20; i++) for (let j = 1; j < 20; j++) {
      const p = new DOMPoint(caja.x + (caja.width * i) / 20, caja.y + (caja.height * j) / 20);
      if (!forma.isPointInFill(p)) continue;
      const enPantalla = p.matrixTransform(matriz);
      if (document.elementFromPoint(enPantalla.x, enPantalla.y) === forma) return { x: enPantalla.x, y: enPantalla.y };
    }
    return null;
  });
  // La rueda se descubre con un barrido: hasta que termina, la tajada no recibe el toque.
  await expect.poll(buscar, { timeout: 10_000 }).not.toBeNull();
  const punto = (await buscar())!;
  await page.mouse.click(punto.x, punto.y);
}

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
  // Los tableros reparten el pronóstico: el cliente de SAP de la demostración es un constructor de Antioquia, y sus
  // pedidos traen segmento. Sin nada elegido no hay tabla de detalle: los tableros ya lo dicen todo.
  const tableros = page.getByTestId("tableros-pronostico");
  const detalle = page.getByTestId("detalle-pronostico");
  const filtros = page.getByTestId("filtros-pronostico");
  await expect(tableros.getByRole("region", { name: "Pronóstico por zona" }).getByRole("button", { name: /ANTIOQUIA/ })).toBeVisible();
  await expect(tableros.getByRole("region", { name: "Pronóstico por canal" }).getByRole("button", { name: /Canal Constructores/ })).toBeVisible();
  await expect(tableros).not.toContainText("Constructores ·");
  await expect(detalle).toHaveCount(0);
  // Cada reparto en su figura: canal en pastel, zona en anillo con el total al centro, y vendedor, subgrupo y país
  // en clasificación; cada tablero abre con su frase.
  const pastel = tableros.locator('[data-tablero="pie"]');
  await expect(pastel).toHaveAttribute("aria-label", "Pronóstico por canal");
  await expect(tableros.locator('[data-tablero="ring"]')).toHaveAttribute("aria-label", "Pronóstico por zona");
  await expect(tableros.locator('[data-tablero="ring"] svg')).toContainText("TOTAL");
  await expect(tableros.locator('[data-tablero="rank"]').nth(1)).toHaveAttribute("aria-label", "Pronóstico por subgrupo o segmento");
  // Las filas del pastel y del anillo traen sus capas en colores, como las demás.
  await expect(pastel.locator(".sala-capas").first()).toBeVisible();
  await expect(tableros.locator('[data-tablero="rank"]').first()).toHaveAttribute("aria-label", "Pronóstico por vendedor");
  await expect(tableros.getByTestId("frase-del-tablero").first()).toBeVisible();
  // Tocar una tajada del pastel filtra por ese canal, igual que su fila; otro toque lo quita.
  await tocarTajada(page, pastel.locator(".tajada").first());
  await expect(page).toHaveURL(/canal=/);
  await expect(detalle).toBeVisible();
  await tocarTajada(page, pastel.locator(".tajada").first());
  await expect(page).not.toHaveURL(/canal=/);
  await expect(detalle).toHaveCount(0);
  // Al tocar un vendedor aparece el detalle con sus clientes y las cifras por capa; otro toque lo quita.
  const vendedor = tableros.getByRole("region", { name: "Pronóstico por vendedor" }).getByRole("button", { name: /VENDEDOR DEMO/ });
  await vendedor.click();
  await expect(page).toHaveURL(/vendedor=/);
  await expect(detalle.getByRole("heading")).toContainText("VENDEDOR DEMO");
  await expect(detalle.getByTestId("cliente-del-detalle").filter({ hasText: "CONSTRUCTORA ALTOS DEL VALLE" })).toBeVisible();
  await expect(detalle.getByRole("columnheader", { name: "Pedidos y entregas abiertos" })).toBeVisible();
  await expect(detalle.getByRole("columnheader", { name: "Participación" })).toBeVisible();
  await vendedor.click();
  await expect(page).not.toHaveURL(/vendedor=/);
  await expect(detalle).toHaveCount(0);
  // El canal de la barra de arriba también abre el detalle, y el mercado lo acota.
  await filtros.getByLabel("Canal", { exact: true }).selectOption("Canal Constructores");
  await expect(page).toHaveURL(/canal=Canal/);
  await expect(detalle.getByTestId("cliente-del-detalle").filter({ hasText: "CONSTRUCTORA ALTOS DEL VALLE" })).toBeVisible();
  await filtros.getByLabel("Mercado", { exact: true }).selectOption("internacional");
  await expect(page).toHaveURL(/mercado=internacional/);
  await expect(detalle.getByTestId("cliente-del-detalle").filter({ hasText: "CONSTRUCTORA ALTOS DEL VALLE" })).toHaveCount(0);
  await filtros.getByLabel("Mercado", { exact: true }).selectOption("");
  await expect(page).not.toHaveURL(/mercado=/);
  await filtros.getByLabel("Canal", { exact: true }).selectOption("");
  await expect(page).not.toHaveURL(/canal=|mercado=/);
  // El segmento de un constructor va sin su prefijo, y el detalle explica de dónde sale.
  await tableros.getByRole("region", { name: "Pronóstico por subgrupo o segmento" }).getByRole("button", { name: /Vivienda No VIS/ }).click();
  await expect(page).toHaveURL(/grupo=/);
  await expect(detalle.getByRole("heading")).toContainText("Vivienda No VIS");
  await expect(detalle).not.toContainText("Constructores ·");
  await expect(detalle).toContainText("Los constructores del mercado nacional van por el segmento del pedido o de la venta");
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
  // Debajo de los tableros aparece el detalle de la zona, con sus clientes.
  const detalle = page.getByTestId("detalle-pronostico");
  await expect(detalle.getByRole("heading")).toContainText("ANTIOQUIA");
  await expect(detalle.getByTestId("cliente-del-detalle").first()).toBeVisible();
  // Con filtros no se compara contra la meta, que es del total.
  await expect(seccion.getByRole("meter")).toHaveCount(0);
  await antioquia.click();
  await expect(page).not.toHaveURL(/zona=/);
  await expect(detalle).toHaveCount(0);
  await expect.poll(titular).toBe(total);
});

test("una oportunidad sin fecha de entrega no suma: se lista aparte, y al ponerle «Entrega estimada» sale de la lista", async ({ browser }) => {
  const page = await (await browser.newContext({ storageState: sesion("admin") })).newPage();
  await page.goto("/pronostico?tipo=year");
  const sinEntrega = page.getByTestId("real-sin-entrega");
  await expect(sinEntrega).toContainText("Sin fecha de entrega");
  await expect(sinEntrega).toContainText("no suma al pronóstico");
  await sinEntrega.locator("summary").click();
  const fila = sinEntrega.getByRole("row", { name: /Plaza Andina · Baterías sanitarias/ });
  await expect(fila).toBeVisible();
  // Desde la lista se abre la oportunidad; el formulario pide la «Entrega estimada» aparte de la fecha de cierre.
  await fila.getByRole("link").click();
  await expect(page).toHaveURL(/\/oportunidades\/[0-9a-f-]{36}$/);
  await page.goto(`${page.url()}/editar`);
  await expect(page.getByLabel(/Fecha de cierre/)).toBeVisible();
  const entrega = page.getByLabel(/Entrega estimada/);
  await expect(entrega).toHaveValue("");
  await entrega.fill("2031-08-15");
  await page.getByRole("button", { name: "Guardar" }).first().click();
  await expect(page).toHaveURL(/\/oportunidades\/[0-9a-f-]{36}$/);
  await page.goto("/pronostico?tipo=year");
  await expect(page.getByRole("region", { name: "Pronóstico con lo real de SAP" })).toBeVisible();
  await expect(page.getByTestId("real-sin-entrega").getByRole("row", { name: /Plaza Andina · Baterías sanitarias/ })).toHaveCount(0);
});

test("una oportunidad en etapa de 30 % o menos no suma al pronóstico: se lista aparte como etapa temprana", async ({ browser }) => {
  const page = await (await browser.newContext({ storageState: sesion("admin") })).newPage();
  // «Santa Lucía · Torre de hospitalización» está en Prospección y se entrega en unos 150 días: se mira su año.
  const entrega = new Date(Date.now() + 150 * 86_400_000).toISOString().slice(0, 10);
  await page.goto(`/pronostico?tipo=year&inicio=${entrega}`);
  const seccion = page.getByRole("region", { name: "Pronóstico con lo real de SAP" });
  await expect(seccion).toContainText("Abiertas en el CRM con más de 30 % de probabilidad");
  const temprana = seccion.getByTestId("real-etapa-temprana");
  await expect(temprana).toContainText("En etapa temprana");
  await expect(temprana).toContainText("no suma al pronóstico");
  await temprana.locator("summary").click();
  const fila = temprana.getByRole("row", { name: /Santa Lucía · Torre de hospitalización/ });
  await expect(fila).toContainText("Prospección");
  await expect(fila).toContainText("$430,000,000");
});
