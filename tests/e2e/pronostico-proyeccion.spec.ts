import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { sesion } from "./ayuda";

// Proyección estadística del pronóstico: Canal Distribución y B2C del mercado nacional se proyectan con el promedio de
// los últimos 6 meses completos de cada cliente, menos lo que ya tiene puesto en el mes. Aquí el agente sube cuatro
// meses de historia de un distribuidor (12 millones al mes: promedio de 8) y uno ocasional (6 millones una vez: bolsa
// de 1 millón); al final deja esos meses vacíos para no tocar las demás pruebas.

const hoy = new Date();
const mesDe = (n: number) => {
  const d = new Date(hoy.getFullYear(), hoy.getMonth() + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const CABECERA = "Fecha,Mes,Año,# Factura,TipoVentas,Zona,Territorio,Grupo de Cliente,Vendedor Senior,Código Cliente,Nombre cliente,Valor Total,Subgrupo de Cliente,Segmento del cliente,FAMILIA,Grupo de Artículo,Código Punto de Venta";
// Meses con historia: los cuatro del distribuidor nacional y los de dos distribuidores del exterior. Uno compra cada
// 4 meses y va al día (hace 9, 5 y 1 meses: le toca dentro de 3); el otro también, pero va atrasado (hace 11, 8 y 5).
const ATRAS = [11, 9, 8, 5, 4, 3, 2, 1];
const MESES = ATRAS.map((n) => mesDe(-n));
const exterior = (mes: string, factura: string, codigo: string, nombre: string, pais: string, valor: number) =>
  `${mes}-28,x,${mes.slice(0, 4)},${factura},Exterior,EXTERIOR,${pais},Canal Distribución,LUIS DEMO,${codigo},${nombre},${valor},Mayorista Exterior,N/A,BAÑO,PT,`;
const lineas = (mes: string, k: number) => [
  ...(k <= 4 ? [nacional(mes, k)] : []),
  ...(k === 4 ? [`${mes}-09,x,${mes.slice(0, 4)},7799,Nacional,ANTIOQUIA,Antioquia,Canal Distribución,LUIS DEMO,CN800900200,DEPOSITO OCASIONAL,6000000,Detallistas Regional,N/A,BAÑO,PT,`] : []),
  ...([9, 5, 1].includes(k) ? [exterior(mes, `78${k}1`, "CE800700100", "ISLA DEPOT LIMITED", "Jamaica", 30000000)] : []),
  ...([11, 8, 5].includes(k) ? [exterior(mes, `79${k}1`, "CE800700200", "ANDES TRADING CIA", "Ecuador", 20000000)] : []),
  // Una sola compra en los 12 meses: no se proyecta uno por uno, queda «fuera del análisis».
  ...(k === 11 ? [exterior(mes, "7701", "CE800700300", "CARIBE UNICO LTD", "Aruba", 5000000)] : []),
];
const nacional = (mes: string, i: number) =>
  `${mes}-28,x,${mes.slice(0, 4)},77${i}1,Nacional,ANTIOQUIA,Antioquia,Canal Distribución,LUIS DEMO,CN800900100-01,FERRETERIA PROYECTADA NORTE,12000000,Detallistas Regional,N/A,BAÑO,PT,`;

const subir = (conVentas: boolean) => {
  const cfg = JSON.parse(readFileSync("test-results/agente-sap-demo.json", "utf8"));
  MESES.forEach((mes, i) => writeFileSync(`${cfg.ventasCsvDir}/Ventas SAP ${mes}.csv`, `﻿${[CABECERA, ...(conVentas ? lineas(mes, ATRAS[i]) : [])].join("\n")}\n`));
  return execFileSync(process.execPath, ["agente-sap/agente.mjs", "ventas"], {
    encoding: "utf8",
    env: { ...process.env, AGENTE_SAP_CONFIG: "test-results/agente-sap-demo.json", AGENTE_SAP_PASSWORD: cfg.demoSapPassword, AGENTE_CRM_PASSWORD: cfg.demoCrmPassword },
  });
};
// Una cifra compacta («$8 M», «$500 mil», «$0») o en millones («114,3») leída en millones.
const millones = (texto: string) => {
  const n = Number(texto.replace(/[^\d.]/g, ""));
  return /mil\b/.test(texto) && !/Millones/.test(texto) ? n / 1000 : /\$/.test(texto) && !/ M\b/.test(texto) ? n / 1e6 : n;
};

test.describe("proyección estadística del pronóstico", () => {
  test.afterAll(() => { subir(false); });

  test("la dirección ve la proyección de Distribución como una capa aparte, con su explicación y sus clientes", async ({ browser }) => {
    expect(subir(true)).toMatch(/8 meses actualizados, 12 líneas/);
    const page = await (await browser.newContext({ storageState: sesion("admin") })).newPage();
    // El mes siguiente: todavía sin nada puesto, cada cliente proyecta su promedio.
    await page.goto(`/pronostico?tipo=month&inicio=${mesDe(1)}-01`);
    const seccion = page.getByRole("region", { name: "Pronóstico con lo real de SAP" });
    await expect(seccion).toContainText("y la proyección estadística de Canal Distribución y B2C");
    const proyectado = millones(await seccion.getByTestId("real-projected").innerText());
    // 8 del distribuidor y hasta 1 de la bolsa (menos lo que la demostración ya tenga puesto en ese mes).
    expect(proyectado).toBeGreaterThanOrEqual(7.9);
    expect(proyectado).toBeLessThanOrEqual(9.1);
    // El total del periodo incluye la proyección junto a las otras tres capas.
    const capa = async (id: string) => millones(await seccion.getByTestId(`real-${id}`).innerText());
    const total = millones(await seccion.getByTestId("pronostico-real").innerText());
    expect(Math.abs(total - (await capa("invoiced") + await capa("backlog") + await capa("opportunities") + proyectado))).toBeLessThan(2.1);
    // De dónde sale: el distribuidor que compra casi todos los meses va por su nombre; el ocasional, en la bolsa.
    const detalle = seccion.getByTestId("real-proyeccion");
    await expect(detalle).toContainText("1 cliente uno por uno");
    await detalle.locator("summary").click();
    await expect(detalle).toContainText("promedio mensual de sus últimos 6 meses completos");
    await expect(detalle.getByRole("columnheader", { name: "Ya puesto" })).toBeVisible();
    const cliente = detalle.getByTestId("proyeccion-cliente").filter({ hasText: "FERRETERIA PROYECTADA NORTE" });
    await expect(cliente).toContainText("8,000,000");
    const bolsa = detalle.getByTestId("proyeccion-cliente").filter({ hasText: "Ocasionales y nuevos · Canal Distribución" });
    await expect(bolsa).toContainText("Bolsa");
    await expect(bolsa).toContainText("1,000,000");
    // En la gráfica y en su tabla es una capa más, con su nombre.
    await expect(seccion.getByRole("list", { name: "Leyenda" })).toContainText("Proyección estadística");
    await seccion.getByText("Ver datos en tabla").click();
    await expect(seccion.getByRole("columnheader", { name: "Proyección estadística" })).toBeVisible();
    // En el tablero por canal, Distribución trae la proyección; al tocar un vendedor, el detalle lo abre en sus clientes.
    const tableros = page.getByTestId("tableros-pronostico");
    // El resumen de la fila sale con el cursor en cualquier parte de ella (el nombre, la cifra o la barra de capas),
    // pegado al cursor, y se quita al salir. También sale sobre la tajada del pastel.
    const canal = tableros.getByRole("region", { name: "Pronóstico por canal" });
    const fila = canal.getByRole("button", { name: /Canal Distribución/ });
    const resumen = page.getByTestId("resumen-de-fila");
    await fila.scrollIntoViewIfNeeded();
    const caja = (await fila.boundingBox())!;
    for (const [fx, fy] of [[0.15, 0.3], [0.9, 0.3], [0.5, 0.85]]) {
      await page.mouse.move(caja.x + caja.width * fx, caja.y + caja.height * fy);
      await expect(resumen).toBeVisible();
      await expect(resumen).toContainText("Canal Distribución");
      await expect(resumen).toContainText("Proyección estadística");
      const tarjeta = (await resumen.boundingBox())!;
      expect(Math.abs(tarjeta.y - (caja.y + caja.height * fy))).toBeLessThan(tarjeta.height + 40);
    }
    await page.mouse.move(2, 2);
    await expect(resumen).toHaveCount(0);
    await canal.locator("svg.sala-rueda .tajada").first().hover();
    await expect(resumen).toContainText(/Canal \S+/);
    await expect(resumen).toContainText(/Oportunidades|Pedidos y entregas abiertos|Facturado/);
    await page.mouse.move(2, 2);
    await expect(resumen).toHaveCount(0);
    await page.getByTestId("filtros-pronostico").getByLabel("Canal", { exact: true }).selectOption("Canal Distribución");
    await expect(page).toHaveURL(/canal=Canal/);
    await tableros.getByRole("region", { name: "Pronóstico por vendedor" }).getByRole("button", { name: /LUIS DEMO/ }).click();
    await expect(page).toHaveURL(/vendedor=/);
    const clientes = page.getByTestId("detalle-pronostico");
    await expect(clientes.getByRole("columnheader", { name: "Proyección estadística" })).toBeVisible();
    await expect(clientes.getByTestId("cliente-del-detalle").filter({ hasText: "FERRETERIA PROYECTADA NORTE" })).toBeVisible();
    // Un mes que ya pasó no lleva proyección.
    await page.goto(`/pronostico?tipo=month&inicio=${mesDe(-1)}-01`);
    await expect(page.getByRole("region", { name: "Pronóstico con lo real de SAP" }).getByTestId("real-proyeccion")).toHaveCount(0);
    await page.context().close();
  });

  test("clientes por pedir: el exterior se proyecta cuando le toca, y un administrador da de baja un mes", async ({ browser }) => {
    subir(true);
    const page = await (await browser.newContext({ storageState: sesion("admin") })).newPage();
    // En el mes en que le toca al que va al día (dentro de 3 meses) sale su compra usual, y en el tablero por país.
    await page.goto(`/pronostico?tipo=month&inicio=${mesDe(3)}-01`);
    const detalle = page.getByTestId("real-proyeccion");
    await detalle.locator("summary").click();
    await expect(detalle).toContainText("Canal Distribución del exterior va por frecuencia de compra");
    await expect(detalle.getByTestId("proyeccion-cliente").filter({ hasText: "ISLA DEPOT LIMITED" })).toContainText("30,000,000");
    await expect(page.getByTestId("tableros-pronostico").getByRole("region", { name: "Pronóstico por país" }).getByRole("button", { name: /Jamaica/ })).toBeVisible();
    await detalle.getByRole("link", { name: "Ver clientes por pedir" }).click();
    await expect(page.getByRole("heading", { name: "Clientes por pedir" })).toBeVisible();
    // La lista: el que va al día compra cada 4 meses y le toca más adelante; el otro va atrasado.
    const lista = page.getByRole("region", { name: "Clientes por pedir" });
    const alDia = lista.getByTestId("cliente-por-pedir").filter({ hasText: "ISLA DEPOT LIMITED" });
    await expect(alDia).toContainText("Cada 4 meses");
    await expect(alDia).toContainText("Más adelante");
    const atrasado = lista.getByTestId("cliente-por-pedir").filter({ hasText: "ANDES TRADING CIA" });
    await expect(atrasado).toContainText("Atrasado");
    await expect(atrasado).toContainText("Le tocaba en");
    await expect(page.getByTestId("por-pedir-atrasados").locator("xpath=..")).toContainText("1 cliente");
    await lista.getByLabel("Solo los que deben pedir ya").check();
    await expect(lista.getByTestId("cliente-por-pedir")).toHaveCount(1);
    await lista.getByLabel("Solo los que deben pedir ya").uncheck();
    // Fuera del análisis: el que compró una sola vez en 12 meses no se proyecta uno por uno y sale en su lista.
    await expect(lista.getByTestId("cliente-por-pedir").filter({ hasText: "CARIBE UNICO LTD" })).toHaveCount(0);
    await expect(page.getByTestId("por-pedir-fuera")).not.toHaveText("0");
    const fuera = page.getByRole("region", { name: "Fuera del análisis" }).getByTestId("cliente-fuera").filter({ hasText: "CARIBE UNICO LTD" });
    await expect(fuera).toContainText("Nuevo");
    await expect(fuera).toContainText("Aruba");
    await expect(fuera).toContainText("11 meses sin comprar");
    // Confirmar el mes. «No compra este mes»: deja de proyectarse este mes y pasa al siguiente.
    const antes = await atrasado.getByTestId("le-toca").innerText();
    const confirmar = atrasado.getByRole("combobox", { name: /^Confirmar .+ · ANDES TRADING CIA$/ });
    await confirmar.selectOption({ label: "No compra este mes" });
    await atrasado.getByLabel("Razón · ANDES TRADING CIA").fill("Confirmó que pide el otro mes");
    await atrasado.getByRole("button", { name: "Guardar" }).click();
    await expect(atrasado.getByTestId("baja")).toContainText("no compra");
    await expect(atrasado.getByTestId("baja")).toContainText("Confirmó que pide el otro mes");
    await expect(atrasado.getByTestId("le-toca")).not.toHaveText(antes, { ignoreCase: true });
    await expect(page.getByTestId("por-pedir-bajas")).toHaveText("1");
    // Volver a la estadística lo devuelve a su mes.
    await atrasado.getByRole("button", { name: "Volver a la estadística" }).click();
    await expect(atrasado.getByTestId("baja")).toHaveCount(0);
    await expect(atrasado.getByTestId("le-toca")).toHaveText(antes, { ignoreCase: true });
    // «Falta por pedir»: el valor es obligatorio; al guardarlo, el mes queda como su compra y se ve lo que decía la estadística.
    await confirmar.selectOption({ label: "Falta por pedir…" });
    await expect(atrasado.getByRole("button", { name: "Guardar" })).toBeDisabled();
    await atrasado.getByLabel("Valor que falta por pedir · ANDES TRADING CIA").fill("5000000");
    await atrasado.getByRole("button", { name: "Guardar" }).click();
    await expect(atrasado.getByTestId("baja")).toContainText("falta por pedir");
    await expect(atrasado.getByTestId("baja")).toContainText("la estadística decía");
    await expect(atrasado).toContainText("Ya pidió");
    await atrasado.getByRole("button", { name: "Volver a la estadística" }).click();
    await expect(atrasado.getByTestId("baja")).toHaveCount(0);
    await expect(atrasado).toContainText("Atrasado");
    // «Cierra en lo ya pedido»: no se proyecta nada más ese mes.
    await confirmar.selectOption("closed");
    await atrasado.getByRole("button", { name: "Guardar" }).click();
    await expect(atrasado.getByTestId("baja")).toContainText("cierra en lo ya pedido");
    await expect(atrasado.getByTestId("proyectado")).toHaveText("—");
    await atrasado.getByRole("button", { name: "Volver a la estadística" }).click();
    await expect(atrasado.getByTestId("baja")).toHaveCount(0);
    // Baja definitiva: no se proyecta hasta que vuelva a comprar o se restaure.
    await confirmar.selectOption({ label: "Ya no compra (baja definitiva)" });
    await atrasado.getByLabel("Razón · ANDES TRADING CIA").fill("Cerró la operación");
    await atrasado.getByRole("button", { name: "Guardar" }).click();
    await expect(atrasado.getByTestId("baja-definitiva")).toContainText("Cerró la operación");
    await expect(atrasado).toContainText("Ya no compra");
    await expect(atrasado.getByTestId("proyectado")).toHaveText("—");
    await expect(confirmar).toHaveCount(0);
    await atrasado.getByRole("button", { name: "Restaurar" }).click();
    await expect(atrasado.getByTestId("baja-definitiva")).toHaveCount(0);
    await expect(atrasado.getByTestId("le-toca")).toHaveText(antes, { ignoreCase: true });
    await expect(atrasado).toContainText("Atrasado");
    // Al adelantar al mes en curso un pedido de ese cliente, menor que su compra usual, se pregunta si con él ya
    // completó su compra. (Si al mes ya no le quedan días hábiles no hay nada proyectado y no se pregunta.)
    if ((await atrasado.getByTestId("proyectado").innerText()).trim() !== "$0") {
      await page.goto("/pronostico/ajustes");
      await page.waitForLoadState("networkidle");
      const pedido = page.getByRole("region", { name: "Pedidos de los meses siguientes" }).getByRole("listitem", { name: "Pedido 87402" });
      await pedido.getByRole("combobox", { name: /Contar en/ }).selectOption({ index: 1 });
      await pedido.getByRole("button", { name: "Guardar" }).click();
      const pregunta = pedido.getByTestId("confirmar-mes");
      await expect(pregunta).toContainText("ANDES TRADING CIA");
      await expect(pregunta).toContainText("¿ya completó su compra de");
      await pregunta.getByRole("button", { name: "Sí, cierra en lo ya pedido" }).click();
      await expect(pedido.getByText("Confirmación guardada")).toBeVisible();
      await expect(pregunta).toHaveCount(0);
      // En «Clientes por pedir» queda como su compra del mes, con lo que decía la estadística; se deshace todo.
      await page.goto("/pronostico/clientes-por-pedir");
      await expect(atrasado).toContainText("Ya pidió");
      await expect(atrasado.getByTestId("baja")).toContainText("cierra en lo ya pedido");
      await atrasado.getByRole("button", { name: "Volver a la estadística" }).click();
      await expect(atrasado.getByTestId("baja")).toHaveCount(0);
      await page.goto("/pronostico/ajustes");
      await page.waitForLoadState("networkidle");
      await pedido.getByRole("combobox", { name: /Contar en/ }).selectOption({ index: 0 });
      await pedido.getByRole("button", { name: "Guardar" }).click();
      await expect(pedido.getByText("Ajuste eliminado")).toBeVisible();
    }
    await page.context().close();
    // Una asesora sin esos clientes no ve la lista ni puede dar de baja.
    const asesora = await (await browser.newContext({ storageState: sesion("asesora") })).newPage();
    await asesora.goto("/pronostico/clientes-por-pedir");
    await expect(asesora.getByTestId("cliente-por-pedir")).toHaveCount(0);
    await asesora.context().close();
  });

  test("en el celular la proyección y su tabla caben sin desbordar la página", async ({ browser }) => {
    subir(true);
    const page = await (await browser.newContext({ storageState: sesion("admin"), viewport: { width: 390, height: 844 }, hasTouch: true })).newPage();
    await page.goto(`/pronostico?tipo=month&inicio=${mesDe(1)}-01`);
    const detalle = page.getByTestId("real-proyeccion");
    await detalle.locator("summary").click();
    await expect(detalle.getByTestId("proyeccion-cliente").first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.goto("/pronostico/clientes-por-pedir");
    await expect(page.getByTestId("cliente-por-pedir").first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.context().close();
  });
});
