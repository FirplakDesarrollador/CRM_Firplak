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
const MESES = [-4, -3, -2, -1].map(mesDe);
const lineas = (mes: string, i: number) => [
  `${mes}-28,x,${mes.slice(0, 4)},77${i}1,Nacional,ANTIOQUIA,Antioquia,Canal Distribución,LUIS DEMO,CN800900100-01,FERRETERIA PROYECTADA NORTE,12000000,Detallistas Regional,N/A,BAÑO,PT,`,
  ...(i === 0 ? [`${mes}-09,x,${mes.slice(0, 4)},7799,Nacional,ANTIOQUIA,Antioquia,Canal Distribución,LUIS DEMO,CN800900200,DEPOSITO OCASIONAL,6000000,Detallistas Regional,N/A,BAÑO,PT,`] : []),
];

const subir = (conVentas: boolean) => {
  const cfg = JSON.parse(readFileSync("test-results/agente-sap-demo.json", "utf8"));
  MESES.forEach((mes, i) => writeFileSync(`${cfg.ventasCsvDir}/Ventas SAP ${mes}.csv`, `﻿${[CABECERA, ...(conVentas ? lineas(mes, i) : [])].join("\n")}\n`));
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
    expect(subir(true)).toMatch(/4 meses actualizados, 5 líneas/);
    const page = await (await browser.newContext({ storageState: sesion("admin") })).newPage();
    // El mes siguiente: todavía sin nada puesto, cada cliente proyecta su promedio.
    await page.goto(`/pronostico?tipo=month&inicio=${mesDe(1)}-01`);
    const seccion = page.getByRole("region", { name: "Pronóstico con lo real de SAP" });
    await expect(seccion).toContainText("y la proyección estadística de Distribución y B2C nacional");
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
    // En la composición por canal, Distribución trae la proyección y se abre en sus clientes.
    const composicion = page.getByRole("region", { name: "Composición del pronóstico" });
    await composicion.getByRole("link", { name: "Canal", exact: true }).click();
    await expect(composicion.getByRole("columnheader", { name: "Proyección estadística" })).toBeVisible();
    await composicion.getByRole("button", { name: "Canal Distribución" }).click();
    await expect(composicion.getByTestId("cliente-del-corte").filter({ hasText: "FERRETERIA PROYECTADA NORTE" })).toBeVisible();
    // Un mes que ya pasó no lleva proyección.
    await page.goto(`/pronostico?tipo=month&inicio=${mesDe(-1)}-01`);
    await expect(page.getByRole("region", { name: "Pronóstico con lo real de SAP" }).getByTestId("real-proyeccion")).toHaveCount(0);
    await page.context().close();
  });

  test("en el celular la proyección y su tabla caben sin desbordar la página", async ({ browser }) => {
    subir(true);
    const page = await (await browser.newContext({ storageState: sesion("admin"), viewport: { width: 390, height: 844 }, hasTouch: true })).newPage();
    await page.goto(`/pronostico?tipo=month&inicio=${mesDe(1)}-01`);
    const detalle = page.getByTestId("real-proyeccion");
    await detalle.locator("summary").click();
    await expect(detalle.getByTestId("proyeccion-cliente").first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.context().close();
  });
});
