import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { sesion } from "./ayuda";

// El agente de SAP (agente-sap/agente.mjs) corre de verdad contra el SAP simulado y la base de la demo;
// el CRM muestra la copia que dejó, con su hora, en vez de consultar SAP en vivo.
const correrAgente = (...comando: string[]) => {
  const cfg = JSON.parse(readFileSync("test-results/agente-sap-demo.json", "utf8"));
  return execFileSync(process.execPath, ["agente-sap/agente.mjs", ...(comando.length ? comando : ["correr", "--ahora"])], {
    encoding: "utf8",
    env: { ...process.env, AGENTE_SAP_CONFIG: "test-results/agente-sap-demo.json", AGENTE_SAP_PASSWORD: cfg.demoSapPassword, AGENTE_CRM_PASSWORD: cfg.demoCrmPassword },
  });
};

/** Elige la primera planta de un selector, si la lista de valores de plantas tiene alguna. */
async function elegirPlanta(selector: Locator) {
  if ((await selector.locator("option").count()) > 1) await selector.selectOption({ index: 1 });
}

async function elegirOrigen(page: Page, origen: RegExp) {
  await page.goto("/configuracion/sap");
  await page.getByRole("radio", { name: origen }).check();
  await page.getByRole("button", { name: "Guardar origen" }).click();
  await expect(page.getByText("Preferencias guardadas")).toBeVisible();
}

const abrirSapDeCasaViva = async (page: Page) => {
  await page.goto("/cuentas?q=Casa%20Viva");
  await page.getByRole("link", { name: "Almacenes Casa Viva" }).first().click();
  await page.getByRole("tab", { name: "SAP" }).click();
};

test.describe("SAP por agente", () => {
  test.use({ storageState: sesion("admin") });

  test("la ficha muestra la copia que trajo el agente, con su hora, y la corrida queda registrada", async ({ page }) => {
    try {
      await elegirOrigen(page, /Copia del agente/);

      // Antes de la primera corrida no hay copia: lo dice sin error.
      await abrirSapDeCasaViva(page);
      await expect(page.getByText(/Todavía no se ha traído de SAP/)).toBeVisible();

      const salida = correrAgente();
      expect(salida).toMatch(/0 errores/);
      // También trae todo lo pendiente por facturar de la compañía: 7 líneas de pedido abiertas y 1 entrega.
      expect(salida).toMatch(/Pendiente por facturar: 8 líneas/);
      // Y el maestro de clientes de SAP, con los nombres de los subgrupos de su tabla.
      expect(salida).toMatch(/Maestro de clientes: 5 clientes; subgrupos: tabla SUBGRUPOS, 2 nombres/);
      expect(salida).toMatch(/Segmentos de pedido: tabla SEGMENTOS, 1 nombres/);

      await page.reload();
      await expect(page.getByText("Saldo de cartera")).toBeVisible();
      await expect(page.getByText(/Actualizado/)).toBeVisible();
      await expect(page.getByRole("cell", { name: "41210" })).toBeVisible();
      await expect(page.getByRole("cell", { name: "OC-CV-2231" })).toBeVisible();

      // Totales sin y con IVA, y las entregas que aún no se facturan.
      await expect(page.getByRole("columnheader", { name: "Total sin IVA" }).first()).toBeVisible();
      await expect(page.getByRole("columnheader", { name: "Total con IVA" }).first()).toBeVisible();
      await expect(page.getByRole("heading", { name: /Entregas sin facturar/ })).toBeVisible();
      await expect(page.getByRole("cell", { name: "52301" })).toBeVisible();

      // El número del pedido abre sus líneas: cada una con su fecha de despacho y lo que ya está en despacho.
      await page.getByRole("button", { name: "41210" }).click();
      const ventana = page.getByRole("dialog");
      await expect(ventana.getByRole("heading", { name: /Pedido 41210/ })).toBeVisible();
      await expect(ventana.getByRole("row")).toHaveCount(4);
      const pendiente = ventana.getByRole("row").nth(2);
      // 60 pedidas, 0 facturadas, 25 en despacho (producción terminada) y 35 por producir.
      await expect(pendiente.getByRole("cell").nth(0)).toContainText("MUEBLE DE BAÑO FLOTANTE 60 CM");
      await expect(pendiente.getByRole("cell").nth(0)).toContainText("DEMO-MB-060");
      await expect(pendiente.getByRole("cell").nth(1)).toHaveText("60");
      await expect(pendiente.getByRole("cell").nth(2)).toHaveText("0");
      await expect(pendiente.getByRole("cell").nth(3)).toHaveText("25");
      await expect(pendiente.getByRole("cell").nth(4)).toHaveText("35");
      await expect(pendiente.getByRole("cell").nth(5)).toContainText("Abierta");
      await expect(ventana.getByRole("row").nth(1)).toContainText("Entregada");
      // En un pedido corto no hay resumen: repetiría lo que ya se ve.
      await expect(ventana.getByRole("definition")).toHaveCount(0);
      // La ventana usa el ancho disponible (hasta 76rem).
      expect((await ventana.boundingBox())!.width).toBeGreaterThan(1100);
      // Ventana rígida: ella no se desplaza; el cuerpo solo en vertical y la tabla solo a los lados (en el celular
      // un único contenedor en dos ejes dejaba arrastrar todo en diagonal).
      const ejes = (l: Locator) => l.evaluate((el) => { const c = getComputedStyle(el); return `${c.overflowX} ${c.overflowY}`; });
      expect(await ejes(ventana)).toBe("hidden hidden");
      expect(await ejes(ventana.locator(".ventana-sap-cuerpo"))).toBe("hidden auto");
      expect(await ejes(ventana.locator(".ventana-sap-tabla"))).toBe("auto hidden");
      await ventana.getByRole("button", { name: "Cerrar" }).click();
      await expect(ventana).toBeHidden();

      // La entrega y la factura también abren sus líneas, más sencillas: artículo, cantidad, valor unitario y total.
      // La entrega 52301 vale 38 millones con IVA: 31.932.773 sin IVA, en dos líneas (10 muebles y 4 lavamanos).
      await page.getByRole("button", { name: "52301" }).click();
      const entrega = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: /Entrega 52301/ }) });
      await expect(entrega.getByRole("columnheader")).toHaveText(["Artículo", "Cantidad", "Valor unitario", "Valor total"]);
      const mueble = entrega.getByRole("row").nth(1);
      await expect(mueble.getByRole("cell").nth(0)).toContainText("MUEBLE DE BAÑO FLOTANTE 60 CM");
      await expect(mueble.getByRole("cell").nth(0)).toContainText("DEMO-MB-060");
      await expect(mueble.getByRole("cell").nth(1)).toHaveText("10");
      await expect(mueble.getByRole("cell").nth(2)).toHaveText("$1,915,966");
      await expect(mueble.getByRole("cell").nth(3)).toHaveText("$19,159,660");
      await expect(entrega.getByRole("row").nth(2)).toContainText("LAVAMANOS DE SOBREPONER 45 CM");
      await expect(entrega.getByTestId("total-lineas")).toHaveText("$31,932,773");
      await entrega.getByRole("button", { name: "Cerrar" }).click();
      await expect(entrega).toBeHidden();
      await page.getByRole("button", { name: "87240" }).click();
      const factura = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: /Factura 87240/ }) });
      await expect(factura.getByRole("row")).toHaveCount(4);
      await expect(factura.getByRole("row").nth(1).getByRole("cell").nth(1)).toHaveText("10");
      await factura.getByRole("button", { name: "Cerrar" }).click();
      await expect(factura).toBeHidden();

      // Un pedido de muchas líneas sí lleva el resumen arriba.
      await page.goto("/cuentas?q=Altos%20del%20Valle");
      await page.getByRole("link", { name: /Constructora Altos del Valle/ }).first().click();
      await page.getByRole("tab", { name: "SAP" }).click();
      await page.getByRole("button", { name: "41188" }).click();
      const larga = page.getByRole("dialog");
      await expect(larga.getByRole("row")).toHaveCount(7);
      // 60 pedidas, 20 facturadas, 40 en despacho (sale de bodega) y 0 por producir.
      await expect(larga.getByRole("definition")).toHaveText(["60", "20", "40", "0"]);
      await larga.getByRole("button", { name: "Cerrar" }).click();

      // El inventario de un producto también sale de la copia.
      await page.goto("/productos?q=DEMO-MB-060");
      await page.getByRole("link", { name: /Mueble/i }).first().click();
      await page.getByRole("tab", { name: "SAP" }).click();
      await expect(page.getByText("En inventario").first()).toBeVisible();
      await expect(page.getByText(/Actualizado/)).toBeVisible();

      await page.goto("/configuracion/sap");
      await expect(page.getByText("Última correcta")).toBeVisible();
      await expect(page.getByRole("cell", { name: "Correcta" }).first()).toBeVisible();
    } finally {
      // Las demás pruebas usan la consulta en vivo contra el SAP simulado.
      await elegirOrigen(page, /Consulta en vivo/);
    }
  });

  test("importa de SAP por medio del agente solo los artículos que se eligen de la lista", async ({ page }) => {
    try {
      await elegirOrigen(page, /Copia del agente/);
      await page.getByLabel(/Código o descripción/).fill("FP-CO-");
      await page.getByRole("button", { name: /Guardar y ver artículos/ }).click();
      // La solicitud queda esperando al agente; nada más pasa hasta que él la atienda.
      await expect(page.getByText(/Enviado al agente de SAP/)).toBeVisible();
      expect(correrAgente("atender")).toMatch(/1 solicitudes atendidas/);
      // Llega la lista completa del filtro: 14 artículos FP-CO- (dos no son de venta) y un kit.
      await expect(page.getByText("13 artículos de SAP con ese filtro. Elige los que quieres importar.")).toBeVisible();
      await expect(page.getByRole("cell", { name: "FP-CO-102", exact: true })).toBeVisible();
      await expect(page.getByText("0 de 13 elegidos")).toBeVisible();

      // Sin marcar nada no se importa nada.
      await page.getByRole("button", { name: /Importar seleccionados/ }).click();
      await expect(page.getByText("Marca al menos un artículo de la lista para importarlo.")).toBeVisible();

      // Buscar en la lista y marcar dos.
      await page.getByPlaceholder("Buscar en la lista").fill("ref 102");
      await expect(page.getByRole("checkbox", { name: /^Elegir FP-CO-/ })).toHaveCount(1);
      await page.getByRole("checkbox", { name: "Elegir FP-CO-102" }).check();
      await page.getByPlaceholder("Buscar en la lista").fill("");
      await page.getByRole("checkbox", { name: "Elegir FP-CO-106" }).check();
      await expect(page.getByText("2 de 13 elegidos")).toBeVisible();
      // La lista trae de SAP el grupo de cada artículo.
      await expect(page.getByRole("row", { name: /FP-CO-102/ })).toContainText("COC03-Kit de cocinas");

      // Con plantas en la lista de valores, la planta es obligatoria: sin ella no se envía nada.
      if ((await page.locator("#sap-plant option").count()) > 1) {
        await page.getByRole("button", { name: "Importar seleccionados (2)" }).click();
        await expect(page.getByRole("alert").filter({ hasText: "Falta elegir" })).toContainText("la planta de los artículos elegidos");
        await elegirPlanta(page.locator("#sap-plant"));
      }
      // El grupo queda atado a la familia: sin elegirla no se importa.
      await page.getByRole("button", { name: "Importar seleccionados (2)" }).click();
      await expect(page.getByText("Para traer el Grupo de Artículo, elige la Familia: el grupo queda atado a ella.")).toBeVisible();
      await page.locator("#sap-family").selectOption("Cocinas");
      await elegirPlanta(page.locator("#sap-plant"));
      await page.getByRole("button", { name: "Importar seleccionados (2)" }).click();
      await expect(page.getByText(/Enviado al agente de SAP/)).toBeVisible();
      expect(correrAgente("atender")).toMatch(/1 solicitudes atendidas/);
      await expect(page.getByText("2 artículos leídos de SAP: 2 productos creados y 0 actualizados. Se agregó 1 grupo de artículo a la lista de valores.")).toBeVisible();

      // Entraron esos dos y ninguno más.
      await page.goto("/productos?q=FP-CO-");
      await expect(page.getByRole("link", { name: /Cocina Integral Ref 102/ }).first()).toBeVisible();
      await expect(page.getByRole("link", { name: /Cocina Integral Ref 106/ }).first()).toBeVisible();
      await expect(page.getByRole("link", { name: /Cocina Integral Ref 110/ })).toHaveCount(0);
      // El producto entró con la familia elegida y el grupo de SAP, que ya está en la lista de valores.
      await page.getByRole("link", { name: /Cocina Integral Ref 102/ }).first().click();
      await expect(page.getByText("COC03-Kit de cocinas").first()).toBeVisible();
      await expect(page.getByText("Cocinas", { exact: true }).first()).toBeVisible();

      // Un kit: al marcarlo aparecen sus componentes, con su cantidad y un selector de planta para cada uno.
      await page.goto("/configuracion/sap");
      await page.getByRole("button", { name: /Guardar y ver artículos/ }).click();
      await expect(page.getByText(/Enviado al agente de SAP/)).toBeVisible();
      correrAgente("atender");
      const kit = page.getByRole("row", { name: /FP-CO-KIT1/ });
      await expect(kit).toContainText("Kit · 2 componentes");
      await expect(page.getByRole("cell", { name: /FP-LV-101/ })).toHaveCount(0);
      await page.getByRole("checkbox", { name: "Elegir FP-CO-KIT1" }).check();
      await expect(page.getByRole("row", { name: /FP-LV-101/ })).toContainText("× 1");
      await expect(page.getByRole("row", { name: /FP-DU-103/ })).toContainText("× 2");
      await page.locator("#sap-family").selectOption("Cocinas");
      const plantaLavamanos = page.getByLabel("Planta de FP-LV-101");
      if (await plantaLavamanos.count()) {
        // Con plantas en la lista de valores, cada componente tiene que llevar la suya.
        await page.getByRole("button", { name: "Importar seleccionados (1)" }).click();
        await expect(page.getByRole("alert").filter({ hasText: "Falta elegir" })).toContainText("FP-LV-101");
        await elegirPlanta(plantaLavamanos);
        await elegirPlanta(page.getByLabel("Planta de FP-DU-103"));
      }
      await page.getByRole("button", { name: "Importar seleccionados (1)" }).click();
      await expect(page.getByText(/Enviado al agente de SAP/)).toBeVisible();
      expect(correrAgente("atender")).toMatch(/1 solicitudes atendidas/);
      // Entran el kit y sus dos componentes, aunque los componentes no se marcaron.
      await expect(page.getByText(/3 artículos leídos de SAP: 3 productos creados y 0 actualizados\. 1 kit quedó con sus componentes\./)).toBeVisible();
      await page.goto("/productos?q=FP-CO-KIT1");
      await page.getByRole("link", { name: /Kit Cocina con Lavamanos/ }).first().click();
      await expect(page.getByText("KIT", { exact: true }).first()).toBeVisible();
      await expect(page.getByRole("link", { name: /Lavamanos Ref 101/ })).toBeVisible();
      await expect(page.getByRole("link", { name: /Ducha Ref 103/ })).toBeVisible();

      // Al volver a listar, la lista dice cuáles ya están en el CRM.
      await page.goto("/configuracion/sap");
      await page.getByRole("button", { name: /Guardar y ver artículos/ }).click();
      await expect(page.getByText(/Enviado al agente de SAP/)).toBeVisible();
      correrAgente("atender");
      await expect(page.getByRole("row", { name: /FP-CO-102/ })).toContainText("Ya está");
      await expect(page.getByRole("row", { name: /FP-CO-110/ })).not.toContainText("Ya está");

      // El mismo campo busca también en la descripción, sin importar mayúsculas.
      const filtro = page.getByLabel(/Código o descripción/);
      await filtro.fill("kit cocina");
      await page.getByRole("button", { name: /Guardar y ver artículos/ }).click();
      await expect(page.getByText(/Enviado al agente de SAP/)).toBeVisible();
      correrAgente("atender");
      await expect(page.getByRole("row", { name: /FP-CO-KIT1/ })).toContainText("KIT COCINA CON LAVAMANOS");
      await expect(page.getByRole("row", { name: /FP-CO-110/ })).toHaveCount(0);
      // Deja el filtro como estaba para las demás pruebas.
      await filtro.fill("FP-CO-");
      await page.getByRole("button", { name: /Guardar y ver artículos/ }).click();
      await expect(page.getByText(/Enviado al agente de SAP/)).toBeVisible();
      correrAgente("atender");
      await expect(page.getByRole("row", { name: /FP-CO-110/ })).toBeVisible();
    } finally {
      await elegirOrigen(page, /Consulta en vivo/);
    }
  });
});
