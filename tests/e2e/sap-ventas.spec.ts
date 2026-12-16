import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { sesion } from "./ayuda";

// Ventas reales de SAP: el agente sube el CSV del mes y el CRM las muestra en Indicadores (con las
// sucursales de un mismo cliente sumadas), en la ficha del cliente y por vendedor en Configuración → SAP.
const hoy = new Date();
const mes = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, "0")}`;
const CSV = [
  "Fecha,Mes,Año,# Factura,TipoVentas,Zona,Territorio,Grupo de Cliente,Vendedor Senior,Código Cliente,Nombre cliente,Valor Total,Subgrupo de Cliente,Segmento del cliente,FAMILIA,Grupo de Artículo,Código Punto de Venta",
  `${mes}-01,x,${hoy.getFullYear()},9001,Nacional,CENTRO DEL PAIS,Meta,Canal Distribución,LUIS DEMO,CN900100200-67,MAXI S A S ACACIAS,5000000,Detallistas Regional,N/A,BAÑO,PT,`,
  `${mes}-01,x,${hoy.getFullYear()},9002,Nacional,TOLIMA GRANDE,Tolima,Canal Distribución,CAMILA ASESORA,CN900100200-74,MAXI S A S IBAGUE,3000000,Detallistas Regional,N/A,COCINAS,PT,`,
  `${mes}-01,x,${hoy.getFullYear()},9003,Excluido,CENTRO DEL PAIS,"Bogotá, D.C.",Canal Constructores,LUIS DEMO,C20001,ALMACENES CASA VIVA S.A.,2500000,Obras Residenciales,Obras Estrato Alto,BAÑO,PT,`,
  `${mes}-01,x,${hoy.getFullYear()},9004,Nacional,CENTRO DEL PAIS,"Bogotá, D.C.",Canal Constructores,LUIS DEMO,C20001,ALMACENES CASA VIVA S.A.,-500000,Obras Residenciales,,BAÑO,PT,`,
  // Mercado internacional: zona Exterior, cliente con código «CE»; el territorio es el país.
  `${mes}-01,x,${hoy.getFullYear()},9005,Exterior,EXTERIOR,Panamá,Canal Distribución,LUIS DEMO,CE777001,ISTMO HOME CENTER,4000000,Mayorista Exterior,N/A,COCINAS,PT,`,
].join("\n");

// El mismo mes del año pasado: la sucursal de Acacias vendió 4 millones; Casa Viva y la de Ibagué no compraron.
const mesAnterior = `${hoy.getFullYear() - 1}-${String(hoy.getMonth() + 1).padStart(2, "0")}`;
const CSV_ANTERIOR = [
  CSV.split("\n")[0],
  `${mesAnterior}-01,x,${hoy.getFullYear() - 1},8001,Nacional,CENTRO DEL PAIS,Meta,Canal Distribución,LUIS DEMO,CN900100200-67,MAXI S A S ACACIAS,4000000`,
].join("\n");

const subirVentas = () => {
  const cfg = JSON.parse(readFileSync("test-results/agente-sap-demo.json", "utf8"));
  writeFileSync(`${cfg.ventasCsvDir}/Ventas SAP ${mes}.csv`, `\uFEFF${CSV}\n`);
  writeFileSync(`${cfg.ventasCsvDir}/Ventas SAP ${mesAnterior}.csv`, `\uFEFF${CSV_ANTERIOR}\n`);
  return execFileSync(process.execPath, ["agente-sap/agente.mjs", "ventas"], {
    encoding: "utf8",
    env: { ...process.env, AGENTE_SAP_CONFIG: "test-results/agente-sap-demo.json", AGENTE_SAP_PASSWORD: cfg.demoSapPassword, AGENTE_CRM_PASSWORD: cfg.demoCrmPassword },
  });
};

// En pantallas anchas el mapa vive en una franja compacta: al tocarla se extiende en su sitio, y se contrae con su botón.
const abrirMapa = async (page: Page) => {
  await page.getByTestId("mapa-franja").click();
  await expect(page.getByTestId("mapa-abierto").locator(".mapa-hud")).toBeVisible();
};
const cerrarMapa = async (page: Page) => {
  await page.getByTestId("mapa-cerrar").click();
  await expect(page.getByTestId("mapa-abierto")).toHaveCount(0);
  await expect(page.getByTestId("mapa-franja")).toBeVisible();
};

// En «Clientes que más compraron» la fila del cliente filtra los demás tableros y su flecha abre las sucursales.
const cliente = (zona: Locator, nombre: RegExp) => zona.getByTestId("cliente").filter({ hasText: nombre });
const sucursales = (zona: Locator, nombre: RegExp) => zona.getByRole("button", { name: new RegExp(`Ver sucursales de .*${nombre.source}`, "i") });

test.describe("ventas reales de SAP", () => {
  // Un archivo generado con una versión vieja del script (sin familia, subgrupo ni segmento) no reemplaza el mes:
  // el agente avisa y lo deja como estaba.
  test("el agente no sube un archivo de ventas sin las columnas nuevas", () => {
    const cfg = JSON.parse(readFileSync("test-results/agente-sap-demo.json", "utf8"));
    const d = new Date(hoy.getFullYear(), hoy.getMonth() - 3, 1);
    const viejo = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const ruta = `${cfg.ventasCsvDir}/Ventas SAP ${viejo}.csv`;
    const correr = () => execFileSync(process.execPath, ["agente-sap/agente.mjs", "ventas"], {
      encoding: "utf8",
      env: { ...process.env, AGENTE_SAP_CONFIG: "test-results/agente-sap-demo.json", AGENTE_SAP_PASSWORD: cfg.demoSapPassword, AGENTE_CRM_PASSWORD: cfg.demoCrmPassword },
    });
    const doce = CSV.split("\n")[0].split(",").slice(0, 12).join(",");
    writeFileSync(ruta, `\uFEFF${doce}\n${viejo}-05,x,${d.getFullYear()},7001,Nacional,CENTRO DEL PAIS,Meta,Canal Distribución,LUIS DEMO,CN900100200-67,MAXI S A S ACACIAS,1000000\n`);
    const salida = correr();
    expect(salida).toMatch(new RegExp(`AVISO ventas ${viejo}: .* no trae Subgrupo de Cliente, Segmento del cliente, FAMILIA`));
    expect(salida).not.toMatch(new RegExp(`Ventas ${viejo}: 1 líneas`));
    // Con el archivo completo el mes sí se sube. Al final queda vacío, para no tocar las demás pruebas.
    writeFileSync(ruta, `\uFEFF${CSV.split("\n")[0]}\n${viejo}-05,x,${d.getFullYear()},7001,Nacional,CENTRO DEL PAIS,Meta,Canal Distribución,LUIS DEMO,CN900100200-67,MAXI S A S ACACIAS,1000000,Detallistas Regional,N/A,BAÑO,PT,\n`);
    expect(correr()).toMatch(new RegExp(`Ventas ${viejo}: 1 líneas`));
    writeFileSync(ruta, `\uFEFF${CSV.split("\n")[0]}\n`);
    correr();
  });

  test("la dirección ve el total con las sucursales agrupadas; el detalle, al abrir el grupo", async ({ browser }) => {
    expect(subirVentas()).toMatch(/2 meses actualizados, 6 líneas/);
    // Sin cambios en el archivo no se vuelve a subir.
    expect(subirVentas()).toMatch(/sin cambios/);

    // Con «menos movimiento» el globo de ventas por país no se mece: sus puntos quedan quietos para tocarlos.
    const admin = await (await browser.newContext({ storageState: sesion("admin"), reducedMotion: "reduce" })).newPage();
    await admin.goto("/indicadores");
    const ventas = admin.getByRole("region", { name: "Ventas reales (SAP)" });
    await expect(ventas.getByRole("heading", { name: "Ventas reales (SAP)" })).toBeVisible();
    // 5 + 3 + 2,5 − 0,5 + 4 = 14 millones: «Excluido», la nota crédito y la venta de Exterior cuentan.
    await expect(ventas.getByText(/5 facturas · 3 clientes/)).toBeVisible();
    // Sala de mando: fichas de telemetría (venta, crecimiento, clientes y factura promedio) y un anillo por canal.
    const telemetria = ventas.getByTestId("telemetria");
    await expect(telemetria).toContainText("Ventas facturadas");
    await expect(telemetria).toContainText("Factura promedio");
    // «Ventas facturadas» ya no repite la serie de «Crecimiento»: dibuja el acumulado día a día del periodo.
    await expect(telemetria.getByTestId("acumulado")).toHaveCount(1);
    await expect(telemetria.getByTestId("acumulado").locator('path[data-serie="periodo"]')).toHaveCount(1);
    await expect(ventas.getByTestId("anillos-canal").locator("circle.anillo")).toHaveCount(2);
    const grupo = cliente(ventas, /Maxi S\.A\.S\./);
    await expect(grupo).toContainText("2 sucursales");
    await expect(ventas.getByText("Maxi S.A.S. Acacias")).toHaveCount(0);
    await sucursales(ventas, /Maxi S\.A\.S\./).click();
    await expect(ventas.getByText("Maxi S.A.S. Acacias")).toBeVisible();
    await expect(ventas.getByText(/CN900100200-74 · Camila Asesora/)).toBeVisible();
    // Un cliente que ya es cuenta del CRM sale con el nombre del CRM y enlaza a su ficha.
    await sucursales(ventas, /Almacenes Casa Viva/).click();
    await ventas.getByRole("link", { name: "Almacenes Casa Viva S.A." }).click();
    await expect(admin.getByRole("heading", { name: "Ventas facturadas, últimos 12 meses" })).toBeVisible();
    // Cada mes con venta lleva su cifra encima de la columna.
    const ventasCuenta = admin.locator("section", { has: admin.getByRole("heading", { name: "Ventas facturadas, últimos 12 meses" }) });
    await expect(ventasCuenta.getByTestId("cifra-columna").first()).toBeVisible();

    // Crecimiento frente a las mismas fechas del año anterior: el grupo duplicó (4 → 8 millones) y Casa Viva es nuevo.
    await admin.goto("/indicadores");
    await expect(ventas.getByText(/Frente al mismo periodo del año anterior/)).toBeVisible();
    await expect(cliente(ventas, /Maxi S\.A\.S\./)).toContainText("+100 %");
    await expect(cliente(ventas, /Almacenes Casa Viva/)).toContainText("Nuevo");
    // Al abrir el grupo, cada sucursal trae el suyo: Acacias creció 25 % y la de Ibagué es nueva.
    await sucursales(ventas, /Maxi S\.A\.S\./).click();
    await expect(ventas.getByRole("listitem").filter({ hasText: "CN900100200-67" }).last()).toContainText("+25 %");
    await sucursales(ventas, /Maxi S\.A\.S\./).click();

    // Los gráficos se filtran entre sí: al tocar un canal, las zonas y los clientes son los de ese canal.
    const canales = ventas.getByRole("list", { name: "Ventas facturadas por canal" });
    const zonas = ventas.getByRole("list", { name: "Ventas facturadas por zona" });
    await expect(zonas.getByRole("button")).toHaveCount(3);
    await canales.getByRole("button", { name: /Canal Constructores/ }).click();
    await expect(ventas.getByRole("button", { name: /Maxi S\.A\.S\./ })).toHaveCount(0);
    await expect(cliente(ventas, /Almacenes Casa Viva/)).toBeVisible();
    await expect(zonas.getByRole("button")).toHaveCount(1);
    await expect(ventas.getByText(/2 facturas · 1 clientes/)).toBeVisible();
    // El gráfico de canales sigue completo, con el elegido marcado.
    await expect(canales.getByRole("button")).toHaveCount(2);
    await expect(canales.getByRole("button", { name: /Canal Constructores/ })).toHaveAttribute("aria-pressed", "true");
    // Se pueden sumar selecciones: el otro canal y una zona dejan solo la sucursal de esa zona.
    await ventas.getByRole("button", { name: "Quitar filtro Canal Constructores" }).click();
    await canales.getByRole("button", { name: /Canal Distribución/ }).click();
    await zonas.getByRole("button", { name: /Tolima Grande/ }).click();
    await expect(cliente(ventas, /Maxi S\.A\.S\. Ibague/)).toBeVisible();
    await expect(ventas.getByText(/1 facturas · 1 clientes/)).toBeVisible();
    await ventas.getByRole("button", { name: "Quitar filtros" }).click();
    await expect(ventas.getByText(/5 facturas · 3 clientes/)).toBeVisible();

    // Participación: el grupo MAXI vendió 8 de 14 millones (57 %); dentro del grupo, Acacias es 5 de 8 (63 %).
    await expect(cliente(ventas, /Maxi S\.A\.S\./).getByTestId("participacion")).toHaveText("57 %");
    await sucursales(ventas, /Maxi S\.A\.S\./).click();
    await expect(ventas.getByRole("listitem").filter({ hasText: "CN900100200-67" }).last().getByTestId("participacion-sucursal")).toHaveText("63 %");
    await sucursales(ventas, /Maxi S\.A\.S\./).click();
    // Por familia de productos: Baño 7 de 14 millones y Cocinas los otros 7.
    const familias = ventas.getByRole("list", { name: "Ventas facturadas por familia de productos" });
    await expect(familias.getByRole("listitem").filter({ hasText: "Baño" })).toContainText("50 %");
    await expect(familias.getByRole("listitem").filter({ hasText: "Cocinas" })).toContainText("50 %");
    // Por subgrupo; el constructor del mercado nacional sale por el segmento de su venta (la nota crédito no trae segmento).
    const grupos = ventas.getByRole("list", { name: "Ventas facturadas por subgrupo o segmento" });
    await expect(grupos.getByRole("listitem").filter({ hasText: "Detallistas Regional" })).toContainText("57 %");
    await expect(grupos.getByRole("listitem").filter({ hasText: "Mayorista Exterior" })).toContainText("29 %");
    // El segmento va solo, sin la palabra «Constructores» delante.
    await expect(grupos.getByRole("listitem").filter({ hasText: "Obras Estrato Alto" })).toBeVisible();
    await expect(grupos.getByRole("listitem").filter({ hasText: "Sin segmento" })).toBeVisible();
    await expect(grupos).not.toContainText("Constructores ·");
    // Ventas por mes: cada barra lleva su cifra, y la leyenda dice en qué unidad va.
    await expect(ventas.getByTestId("cifra-columna").first()).toBeVisible();
    // La cifra va en millones enteros con separador de miles («5,242»), nunca con decimales («5.24»).
    for (const cifra of await ventas.getByTestId("cifra-columna").allTextContents()) expect(cifra).toMatch(/^\d{1,3}(,\d{3})*$/);
    await expect(ventas.getByTestId("leyenda-ventas-mes")).toContainText("Cifra de cada barra en millones de pesos");
    // Las listas largas tienen alto fijo y barra propia: clientes, familias, subgrupos y asesores.
    await expect(ventas.getByTestId("lista-con-barra")).toHaveCount(4);
    // En pantallas anchas el mapa es una franja baja con una tierra pequeña y las cifras clave; el mapa grande no se
    // monta hasta tocarla.
    const franja = ventas.getByTestId("mapa-franja");
    await expect(franja).toBeVisible();
    expect((await franja.boundingBox())!.height).toBeLessThan(200);
    await expect(franja.getByTestId("mapa-mini")).toHaveAttribute("data-destinos", "1");
    await expect(franja.getByTestId("mapa-franja-top")).toContainText("Panamá");
    await expect(franja.getByTestId("mapa-franja-top")).toContainText("100 %");
    await expect(admin.locator(".mapa-hud")).toHaveCount(0);
    // En computador el mapa va justo después de las fichas, antes de «por mes»: lo que se elige en él se ve enseguida abajo.
    const yMapa = (await ventas.getByRole("region", { name: "Ventas facturadas por país" }).boundingBox())!.y;
    expect(yMapa).toBeGreaterThan((await telemetria.boundingBox())!.y);
    expect(yMapa).toBeLessThan((await ventas.getByRole("heading", { name: "Ventas facturadas por mes" }).boundingBox())!.y);
    // Ventas por asesor: el vendedor de SAP, con su participación (Luis 11 de 14 = 79 %).
    const asesores = ventas.getByRole("list", { name: "Ventas facturadas por asesor" });
    await expect(asesores.getByRole("listitem").filter({ hasText: "Luis Demo" })).toContainText("79 %");
    await expect(asesores.getByRole("listitem").filter({ hasText: "Camila Asesora" })).toContainText("21 %");
    // Al tocar la franja el mapa se extiende en su mismo sitio: no es una ventana encima, los tableros siguen debajo
    // y la página lo encuadra completo entre las barras.
    await abrirMapa(admin);
    const abierto = admin.getByTestId("mapa-abierto");
    await expect(abierto.getByRole("heading", { name: "Ventas facturadas por país" })).toBeVisible();
    await expect(franja).toHaveCount(0);
    await expect(admin.getByRole("dialog")).toHaveCount(0);
    expect((await abierto.boundingBox())!.height).toBeGreaterThan(400);
    await expect(abierto).toBeInViewport({ ratio: 0.95 });
    expect((await ventas.getByRole("heading", { name: "Ventas facturadas por mes" }).boundingBox())!.y).toBeGreaterThan((await abierto.boundingBox())!.y + 400);
    // Se contrae con Esc y el foco vuelve a la franja; se vuelve a extender para seguir.
    await admin.keyboard.press("Escape");
    await expect(abierto).toHaveCount(0);
    await expect(franja).toBeFocused();
    await abrirMapa(admin);
    // Ventas por país sobre el globo, solo mercado internacional: un punto por país con su participación.
    const mapa = ventas.getByRole("group", { name: "Mapa de ventas por país" });
    await expect(mapa.getByRole("button", { name: "Panamá, 100 %" })).toBeVisible();
    const paises = ventas.getByRole("list", { name: "Ventas facturadas por país" });
    await expect(paises.getByRole("button")).toHaveCount(1);
    // Al elegir el país, el mapa se acerca y el panel muestra sus principales clientes; se puede volver.
    await paises.getByRole("button", { name: /Panamá/ }).click();
    await expect(ventas.getByRole("list", { name: "Principales clientes · Panamá" })).toContainText("Istmo Home Center");
    await expect(mapa.getByRole("button", { name: "Panamá, 100 %" })).toHaveAttribute("aria-pressed", "true");
    // … y los demás tableros muestran solo lo de ese país.
    await expect(ventas.getByText(/1 facturas · 1 clientes/)).toBeVisible();
    await expect(familias.getByRole("button")).toHaveCount(1);
    await expect.poll(async () => Number(await mapa.getAttribute("data-zoom"))).toBeGreaterThan(1.25);
    await ventas.getByRole("button", { name: "Volver a América" }).click();
    await expect(paises.getByRole("button")).toHaveCount(1);
    await expect.poll(async () => Number(await mapa.getAttribute("data-zoom"))).toBeLessThan(1.1);
    // El punto del mapa también abre el país.
    await mapa.getByRole("button", { name: "Panamá, 100 %" }).click();
    await expect(ventas.getByRole("list", { name: "Principales clientes · Panamá" })).toBeVisible();
    // Con el mapa extendido los tableros de abajo se siguen pudiendo tocar; al contraerlo, lo elegido se conserva y
    // la franja lo nombra.
    await expect(ventas.getByText(/1 facturas · 1 clientes/)).toBeVisible();
    await cerrarMapa(admin);
    await expect(franja).toContainText("Panamá");
    await expect(ventas.getByText(/1 facturas · 1 clientes/)).toBeVisible();
    await abrirMapa(admin);
    await ventas.getByRole("button", { name: "Volver a América" }).click();
    await cerrarMapa(admin);
    // Filtro de mercado: Internacional deja solo Exterior; Nacional lo quita (y conserva «Excluido»).
    await admin.getByLabel("Mercado", { exact: true }).selectOption("internacional");
    await expect(ventas.getByText(/1 facturas · 1 clientes/)).toBeVisible();
    await expect(ventas.getByRole("button", { name: /Maxi S\.A\.S\./ })).toHaveCount(0);
    await admin.getByLabel("Mercado", { exact: true }).selectOption("nacional");
    await expect(ventas.getByText(/4 facturas · 2 clientes/)).toBeVisible();
    await expect(ventas.getByRole("list", { name: "Ventas facturadas por país" })).toHaveCount(0);
    await admin.getByLabel("Mercado", { exact: true }).selectOption("all");
    await expect(ventas.getByText(/5 facturas · 3 clientes/)).toBeVisible();

    // Todos los tableros se filtran entre sí. Al tocar la familia Cocinas: quedan sus 2 facturas, sus 2 clientes y
    // solo el canal que las vendió; el tablero de familias sigue completo para elegir otra.
    await familias.getByRole("button", { name: /Cocinas/ }).click();
    await expect(ventas.getByText(/2 facturas · 2 clientes/)).toBeVisible();
    await expect(familias.getByRole("button")).toHaveCount(2);
    await expect(canales.getByRole("button")).toHaveCount(1);
    await expect(cliente(ventas, /Almacenes Casa Viva/)).toHaveCount(0);
    await expect(ventas.getByRole("button", { name: "Quitar filtro Cocinas" })).toBeVisible();
    await ventas.getByRole("button", { name: "Quitar filtros" }).click();
    await expect(ventas.getByText(/5 facturas · 3 clientes/)).toBeVisible();
    // Al tocar un cliente: las familias, los subgrupos y los asesores son los de ese cliente; la lista de clientes
    // sigue completa. Casa Viva solo compró Baño, por el canal Constructores, con Luis.
    await cliente(ventas, /Almacenes Casa Viva/).click();
    await expect(ventas.getByText(/2 facturas · 1 clientes/)).toBeVisible();
    await expect(familias.getByRole("button")).toHaveCount(1);
    await expect(familias.getByRole("button", { name: /Baño/ })).toBeVisible();
    await expect(asesores.getByRole("button")).toHaveCount(1);
    await expect(ventas.getByRole("list", { name: "Clientes que más compraron" }).getByRole("button", { pressed: true })).toHaveCount(1);
    await expect(cliente(ventas, /Maxi S\.A\.S\./)).toBeVisible();
    await ventas.getByRole("button", { name: /Quitar filtro Almacenes Casa Viva/i }).click();
    await expect(ventas.getByText(/5 facturas · 3 clientes/)).toBeVisible();
    // El asesor sale con su usuario del CRM.
    await expect(asesores.getByRole("button", { name: /Luis Demo/ })).toContainText("Luis Demo");
    // En el celular el usuario y sus clientes bajan a su propio renglón, sin montarse sobre el valor de la fila.
    const tamano = admin.viewportSize()!;
    await admin.setViewportSize({ width: 375, height: 812 });
    const fila = asesores.getByRole("button", { name: /Luis Demo/ });
    await fila.scrollIntoViewIfNeeded();
    const detalle = (await fila.locator("[data-detalle]").boundingBox())!;
    const valor = (await fila.locator("[data-valor]").boundingBox())!;
    expect(detalle.x + detalle.width).toBeLessThanOrEqual(valor.x);
    await admin.setViewportSize(tamano);

    // Cada vendedor de SAP queda relacionado con el usuario del mismo nombre, y se puede cambiar.
    await admin.goto("/configuracion/sap");
    await expect(admin.getByLabel("Usuario del CRM para LUIS DEMO")).toHaveValue(/.+/);
    await expect(admin.getByLabel("Usuario del CRM para LUIS DEMO").locator("option:checked")).toHaveText("Luis Demo");
    await expect(admin.getByLabel("Usuario del CRM para CAMILA ASESORA").locator("option:checked")).toHaveText("Camila Asesora");

    // La asesora solo ve lo de su vendedor de SAP: una sucursal, sin el resto del grupo.
    const asesora = await (await browser.newContext({ storageState: sesion("asesora") })).newPage();
    await asesora.goto("/indicadores");
    const suyas = asesora.getByRole("region", { name: "Ventas reales (SAP)" });
    await expect(suyas.getByText(/1 facturas · 1 clientes/)).toBeVisible();
    await expect(cliente(suyas, /Maxi S\.A\.S\. Ibague/)).toBeVisible();
    await expect(suyas.getByText("2 sucursales")).toHaveCount(0);
  });

  // Colombia también está en el mapa: se toca y el globo se acerca para mostrarla por zonas comerciales.
  // Entrada del globo: la primera vez llega girando hacia América mientras unas partículas forman los contornos, y
  // los puntos de venta aparecen al final. Dura cerca de un segundo y no se repite al filtrar.
  test("el globo entra una sola vez, termina con América al frente y no se repite al elegir un país", async ({ browser }) => {
    subirVentas();
    const page = await (await browser.newContext({ storageState: sesion("admin") })).newPage();
    await page.goto("/indicadores");
    // El globo grande no existe hasta abrir el mapa: su entrada se ve completa, justo al abrirlo.
    await abrirMapa(page);
    const globo = page.locator(".mapa-hud [data-zoom]");
    // Espera a estar a la vista: mientras no lo esté, no ha empezado.
    await globo.scrollIntoViewIfNeeded();
    await expect(globo).toHaveAttribute("data-entrada", "lista");
    await expect.poll(async () => Number(await globo.getAttribute("data-zoom"))).toBeGreaterThan(0.99);
    await expect(globo.locator("svg").first()).toHaveCSS("opacity", "1");
    const punto = globo.getByRole("button", { name: "Panamá, 100 %" });
    await expect(punto).toBeVisible();
    await punto.click();
    await expect(punto).toHaveAttribute("aria-pressed", "true");
    await expect(globo).toHaveAttribute("data-entrada", "lista");
    await page.context().close();
  });

  test("el mapa se acerca con la rueda del mouse, se queda donde se dejó y vuelve con «Vista general»", async ({ browser }) => {
    subirVentas();
    const admin = await (await browser.newContext({ storageState: sesion("admin"), reducedMotion: "reduce" })).newPage();
    await admin.goto("/indicadores");
    await abrirMapa(admin);
    const globo = admin.locator(".mapa-hud [data-zoom]");
    await globo.scrollIntoViewIfNeeded();
    await expect(globo).toHaveAttribute("data-zoom", "1.00");
    const caja = (await globo.boundingBox())!;
    // En pantallas anchas el globo llena todo el panel y la esfera queda a la izquierda, bajo la primera columna.
    await admin.mouse.move(caja.x + caja.width * 0.27, caja.y + caja.height / 2);
    const arriba = await admin.evaluate(() => window.scrollY);
    // La rueda hacia arriba acerca el globo y la página no se mueve.
    await expect(async () => {
      await admin.mouse.wheel(0, -400);
      expect(Number(await globo.getAttribute("data-zoom"))).toBeGreaterThan(1.5);
    }).toPass();
    expect(await admin.evaluate(() => window.scrollY)).toBe(arriba);
    // Se queda acercado (no vuelve solo a América) y ofrece volver.
    const cerca = Number(await globo.getAttribute("data-zoom"));
    await admin.waitForTimeout(3200);
    expect(Number(await globo.getAttribute("data-zoom"))).toBeCloseTo(cerca, 1);
    await globo.getByRole("button", { name: "Vista general" }).click();
    await expect(globo).toHaveAttribute("data-zoom", "1.00");
    await expect(globo.getByRole("button", { name: "Vista general" })).toHaveCount(0);
  });

  test("Colombia se abre por zonas en el mapa: participación sobre la venta nacional y clientes de la zona", async ({ browser }) => {
    subirVentas();
    const admin = await (await browser.newContext({ storageState: sesion("admin"), reducedMotion: "reduce" })).newPage();
    await admin.goto("/indicadores");
    await abrirMapa(admin);
    const mapa = admin.locator(".mapa-hud");
    // En la vista general, Colombia lleva su parte de toda la venta: 10 de 14 millones.
    await expect(mapa.getByTestId("mapa-colombia")).toContainText("71 %");
    await expect(mapa.locator("[data-colombia]")).toBeVisible();
    await expect(async () => {
      await mapa.getByTestId("mapa-colombia").click();
      await expect(mapa.getByRole("heading", { name: "Ventas facturadas por zona" })).toBeVisible({ timeout: 2000 });
    }).toPass();
    // Las zonas con venta, de mayor a menor, con su participación sobre la venta nacional.
    await expect(mapa.getByTestId("mapa-total-nacional")).toHaveText("$10,000,000");
    await expect(mapa.getByTestId("mapa-zona")).toHaveCount(2);
    await expect(mapa.getByTestId("mapa-zona").nth(0)).toContainText("Centro del Pais");
    await expect(mapa.getByTestId("mapa-zona").nth(0)).toContainText("70 %");
    await expect(mapa.getByTestId("mapa-zona").nth(1)).toContainText("30 %");
    // El país se pinta completo: las dos zonas con venta y las seis que no vendieron en el periodo.
    await expect(mapa.locator("[data-zona]")).toHaveCount(8);
    await expect(mapa.locator('[data-zona="CENTRO DEL PAIS"]')).toHaveAttribute("aria-label", "CENTRO DEL PAIS, 70 %");
    // Entrar a Colombia deja los demás tableros en el mercado nacional: salen el cliente y la zona del exterior, y el
    // filtro queda a la vista arriba. El mapa sigue con sus propias cuentas.
    const ventas = admin.getByRole("region", { name: "Ventas reales (SAP)" });
    // El tablero «por zona» de abajo (el mapa tiene su propia lista de zonas).
    const porZona = ventas.locator('ul.space-y-1[aria-label="Ventas facturadas por zona"]');
    await expect(admin.getByTestId("filtro-mercado-nacional")).toBeVisible();
    await expect(ventas.getByText(/facturas · 2 clientes/)).toBeVisible();
    await expect(porZona).not.toContainText("Exterior");
    await expect(porZona).toContainText("Tolima Grande");

    // Al elegir una zona: su detalle, sus clientes, y los demás tableros filtrados por ella.
    await mapa.getByTestId("mapa-zona").filter({ hasText: "Tolima Grande" }).click();
    await expect(mapa.getByTestId("mapa-zona-participacion")).toHaveText("30 %");
    await expect(mapa.getByTestId("mapa-zona-cliente")).toHaveCount(1);
    await expect(mapa.getByTestId("mapa-zona-cliente")).toContainText(/MAXI/i);
    await expect(mapa.getByTestId("mapa-zona-cliente")).toContainText("100 %");
    await expect(admin.getByRole("button", { name: "Quitar filtro Tolima Grande" })).toBeVisible();
    await expect(mapa.locator('[data-zona="TOLIMA GRANDE"]')).toHaveAttribute("aria-pressed", "true");
    // Con el teclado, sobre el mapa mismo, se cambia de zona.
    await mapa.locator('[data-zona="CENTRO DEL PAIS"]').focus();
    await admin.keyboard.press("Enter");
    await expect(mapa.getByRole("heading", { name: "Centro del Pais" })).toBeVisible();
    await expect(mapa.getByTestId("mapa-zona-participacion")).toHaveText("70 %");

    // De vuelta: primero a las zonas (sin filtro) y luego al mundo.
    await mapa.getByRole("button", { name: "Volver a las zonas" }).click();
    await expect(mapa.getByTestId("mapa-zona")).toHaveCount(2);
    await expect(admin.getByRole("button", { name: /Quitar filtro CENTRO/ })).toHaveCount(0);
    await mapa.getByRole("button", { name: "Volver a América" }).click();
    await expect(mapa.getByRole("heading", { name: "Ventas facturadas por país" })).toBeVisible();
    await expect(mapa.getByTestId("mapa-total")).toBeVisible();
    // Al salir de Colombia, los tableros vuelven a toda la venta.
    await expect(admin.getByTestId("filtro-mercado-nacional")).toHaveCount(0);
    await expect(ventas.getByText(/facturas · 3 clientes/)).toBeVisible();
    await expect(porZona).toContainText("Exterior");
    // Y el filtro de arriba también saca de Colombia.
    await mapa.getByTestId("mapa-colombia").click();
    await expect(mapa.getByRole("heading", { name: "Ventas facturadas por zona" })).toBeVisible();
    // Con el mapa cerrado, la franja resume el mercado nacional por zonas; al quitar el filtro vuelve a los países.
    await cerrarMapa(admin);
    await expect(admin.getByTestId("mapa-franja")).toContainText("Mercado nacional");
    await expect(admin.getByTestId("mapa-franja-top")).toContainText("Tolima Grande");
    await admin.getByTestId("filtro-mercado-nacional").click();
    await expect(admin.getByTestId("mapa-franja")).toContainText("Mercado internacional");
    // «Reiniciar» devuelve el mapa a su inicio de un solo toque: sin zona, fuera de Colombia y sin filtro nacional.
    await abrirMapa(admin);
    await expect(mapa.getByTestId("mapa-reiniciar")).toHaveCount(0);
    await expect(async () => {
      await mapa.getByTestId("mapa-colombia").click();
      await expect(mapa.getByRole("heading", { name: "Ventas facturadas por zona" })).toBeVisible({ timeout: 2000 });
    }).toPass();
    await mapa.getByTestId("mapa-zona").filter({ hasText: "Tolima Grande" }).click();
    await expect(admin.getByTestId("filtro-mercado-nacional")).toBeVisible();
    await mapa.getByTestId("mapa-reiniciar").click();
    await expect(mapa.getByRole("heading", { name: "Ventas facturadas por país" })).toBeVisible();
    await expect(admin.getByTestId("filtro-mercado-nacional")).toHaveCount(0);
    await expect(mapa.getByTestId("mapa-reiniciar")).toHaveCount(0);
    await expect(ventas.getByText(/facturas · 3 clientes/)).toBeVisible();
    await expect(ventas.getByText(/facturas · 3 clientes/)).toBeVisible();
  });

  // En pantallas anchas, al elegir un país (o una zona de Colombia) el globo queda en el centro y las cifras en dos
  // fichas a los lados: la de la derecha trae la tendencia de 12 meses y el ranking de familias.
  test("al elegir un país o una zona, el globo queda entre dos fichas con la tendencia y las familias (solo en pantallas anchas)", async ({ browser }) => {
    subirVentas();
    const admin = await (await browser.newContext({ storageState: sesion("admin"), reducedMotion: "reduce", viewport: { width: 1440, height: 900 } })).newPage();
    await admin.goto("/indicadores");
    await abrirMapa(admin);
    const mapa = admin.locator(".mapa-hud");
    const cifras = mapa.getByTestId("mapa-ficha-cifras"), tendencia = mapa.getByTestId("mapa-ficha-tendencia");
    await expect(tendencia).toHaveCount(0);
    // En la vista general las cifras van en una ficha de vidrio con desenfoque: se leen aunque el globo pase por detrás.
    const general = mapa.getByTestId("mapa-ficha-general");
    await expect(general).toBeVisible();
    expect(await general.evaluate((el) => { const c = getComputedStyle(el); return c.backdropFilter || c.getPropertyValue("-webkit-backdrop-filter"); })).toContain("blur");
    // Los tableros de ventas tienen su propio radio; ya no marcan las esquinas ni llevan malla de puntos (se veían cargados) y los paneles de
    // gestión del CRM van en vidrio liso.
    const radio = (sel: string) => admin.locator(sel).first().evaluate((el) => getComputedStyle(el).borderTopLeftRadius);
    expect(await admin.locator(".sala section.card[data-tablero]").first().evaluate((el) => getComputedStyle(el, "::after").backgroundImage)).toBe("none");
    expect(await radio(".sala section.card[data-tablero]")).toBe("14px");
    expect(await radio(".sala-crm ~ section.glass, .sala-crm ~ * section.glass")).not.toBe("14px");
    await expect(async () => {
      await mapa.getByTestId("mapa-pais").filter({ hasText: "Panamá" }).click();
      await expect(tendencia).toBeVisible({ timeout: 2000 });
    }).toPass();
    // Las familias del país: solo cocinas, en nombre propio y con participación y crecimiento en enteros.
    // La tendencia tiene sus 12 meses.
    await expect(tendencia.getByTestId("mapa-familia")).toHaveCount(1);
    await expect(tendencia.getByTestId("mapa-familia")).toContainText("Cocinas");
    await expect(tendencia.getByTestId("mapa-familia")).toContainText("100 %");
    await expect(tendencia.getByTestId("mapa-familia").getByTestId("mapa-fila-crecimiento")).toHaveText(/^(—|Nuevo|[+−]?\d+ %)$/);
    // El cliente del país: lo que SAP trae en mayúsculas se muestra en nombre propio, con su crecimiento.
    await expect(cifras.getByTestId("mapa-pais-cliente")).toContainText("Istmo Home Center");
    await expect(cifras.getByTestId("mapa-pais-cliente").getByTestId("mapa-fila-crecimiento")).toHaveText(/^(—|Nuevo|[+−]?\d+ %)$/);
    await expect(tendencia.getByTestId("mapa-tendencia-mes")).toHaveCount(12);
    await expect(cifras.getByTestId("mapa-pais-venta")).toBeVisible();
    // El globo llena todo el panel y se acerca al país, que queda en el centro, entre las dos fichas.
    const caja = async (l: Locator) => (await l.boundingBox())!;
    const [panel, izq, globo, der] = [await caja(mapa), await caja(cifras), await caja(mapa.locator("[data-zoom]")), await caja(tendencia)];
    expect(Math.round(globo.width)).toBe(Math.round(panel.width));
    await expect.poll(async () => Number(await mapa.locator("[data-zoom]").getAttribute("data-zoom"))).toBeGreaterThan(1.8);
    const punto = await caja(mapa.getByRole("button", { name: /^Panamá,/ }));
    const centro = panel.x + panel.width / 2;
    await expect.poll(async () => { const b = await caja(mapa.getByRole("button", { name: /^Panamá,/ })); return Math.abs(b.x + b.width / 2 - centro); }).toBeLessThan(12);
    expect(punto.width).toBeGreaterThan(0);
    expect(izq.x + izq.width).toBeLessThan(centro - 60);
    expect(der.x).toBeGreaterThan(centro + 60);
    // Con una zona de Colombia, lo mismo: Tolima Grande solo vendió cocinas.
    await admin.goto("/indicadores");
    await abrirMapa(admin);
    await expect(async () => {
      await mapa.getByTestId("mapa-colombia").click();
      await expect(mapa.getByRole("heading", { name: "Ventas facturadas por zona" })).toBeVisible({ timeout: 2000 });
    }).toPass();
    await mapa.getByTestId("mapa-zona").filter({ hasText: "Tolima Grande" }).click();
    await expect(tendencia.getByTestId("mapa-familia")).toHaveCount(1);
    await expect(tendencia.getByTestId("mapa-familia")).toContainText("Cocinas");
    await expect(tendencia.getByTestId("mapa-tendencia-total")).toHaveText("$3 M");
    // En pantallas más angostas todo sigue como antes: sin la ficha de la derecha.
    await admin.setViewportSize({ width: 1100, height: 800 });
    await expect(tendencia).toBeHidden();
    await expect(mapa.getByTestId("mapa-zona-participacion")).toBeVisible();
  });

  test("si la consulta falla al filtrar, se avisa y la selección vuelve a la anterior: no quedan filtros nuevos con cifras viejas", async ({ browser }) => {
    subirVentas();
    const admin = await (await browser.newContext({ storageState: sesion("admin"), reducedMotion: "reduce", serviceWorkers: "block" })).newPage();
    await admin.goto("/indicadores");
    const ventas = admin.getByRole("region", { name: "Ventas reales (SAP)" });
    const familias = ventas.getByRole("list", { name: "Ventas facturadas por familia de productos" });
    await expect(ventas.getByText(/5 facturas · 3 clientes/)).toBeVisible();
    // Las consultas de los tableros viajan como acciones del servidor: se cortan en el camino.
    const cortar = (ruta: import("@playwright/test").Route) => (ruta.request().method() === "POST" ? ruta.abort() : ruta.continue());
    await admin.route("**/indicadores**", cortar);
    await familias.getByRole("button", { name: /Cocinas/ }).click();
    await expect(admin.getByTestId("ventas-error")).toBeVisible();
    await expect(ventas.getByText("Viendo solo")).toHaveCount(0);
    await expect(ventas.getByText(/5 facturas · 3 clientes/)).toBeVisible();
    // Al volver la conexión, el mismo toque filtra y el aviso se quita.
    await admin.unroute("**/indicadores**", cortar);
    await familias.getByRole("button", { name: /Cocinas/ }).click();
    await expect(ventas.getByText(/2 facturas · 2 clientes/)).toBeVisible();
    await expect(admin.getByTestId("ventas-error")).toHaveCount(0);
  });

  test("al bajar con un filtro puesto, la barra de filtros queda por encima del mapa abierto", async ({ browser }) => {
    subirVentas();
    const admin = await (await browser.newContext({ storageState: sesion("admin"), reducedMotion: "reduce", viewport: { width: 1440, height: 800 } })).newPage();
    await admin.goto("/indicadores");
    const ventas = admin.getByRole("region", { name: "Ventas reales (SAP)" });
    await abrirMapa(admin);
    await ventas.getByRole("list", { name: "Ventas facturadas por familia de productos" }).getByRole("button", { name: /Cocinas/ }).click();
    const barra = admin.locator(".sala-filtros").first();
    await expect(barra).toContainText("Viendo solo");
    // Se baja hasta que el encabezado del mapa (título, «Reiniciar», contraer) queda justo debajo de la barra fija.
    await expect(async () => {
      await admin.getByTestId("mapa-abierto").evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 70));
      const tope = await admin.getByTestId("mapa-abierto").evaluate((el) => el.getBoundingClientRect().top);
      expect(Math.abs(tope - 70)).toBeLessThan(4);
      const arriba = await barra.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const xs = [r.left + 40, r.left + r.width / 2, r.right - 20, r.right - 90, r.right - 220];
        return xs.every((x) => { const e = document.elementFromPoint(x, r.top + r.height / 2); return !!e && (e === el || el.contains(e)); });
      });
      expect(arriba).toBe(true);
    }).toPass({ timeout: 5000 });
  });

  test("en el celular la barra de filtros va en un renglón y «Quitar filtros» queda siempre a la vista", async ({ browser }) => {
    subirVentas();
    const admin = await (await browser.newContext({ storageState: sesion("admin"), reducedMotion: "reduce", viewport: { width: 390, height: 800 }, hasTouch: true })).newPage();
    await admin.goto("/indicadores");
    const ventas = admin.getByRole("region", { name: "Ventas reales (SAP)" });
    for (const lista of ["Ventas facturadas por familia de productos", "Ventas facturadas por zona", "Ventas facturadas por asesor"]) {
      await ventas.getByRole("list", { name: lista }).getByRole("button").first().click();
    }
    const barra = admin.locator(".sala-filtros[data-tablero]");
    await expect(barra).toContainText("Viendo solo");
    const quitar = barra.getByRole("button", { name: "Quitar filtros" });
    const medidas = async () => barra.evaluate((el) => {
      const b = el.getBoundingClientRect(), q = el.querySelector(".sala-quitar")!.getBoundingClientRect();
      return { alto: b.height, desborda: el.scrollWidth > el.clientWidth, izq: q.left - b.left, altoQuitar: q.height };
    });
    // Un solo renglón que se desliza; «Quitar filtros» va primero, con área táctil de 44 px.
    let m = await medidas();
    expect(m.alto).toBeLessThan(60);
    expect(m.desborda).toBe(true);
    expect(m.izq).toBeLessThan(16);
    expect(m.altoQuitar).toBeGreaterThanOrEqual(44);
    // Al deslizar las etiquetas hasta el final, sigue en su sitio y sirve.
    await barra.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
    m = await medidas();
    expect(m.izq).toBeLessThan(16);
    await quitar.click();
    await expect(ventas.getByText("Viendo solo")).toHaveCount(0);
  });

  test("el periodo personalizado no se pierde al elegir primero una fecha final anterior al inicio", async ({ browser }) => {
    subirVentas();
    const page = await (await browser.newContext({ storageState: sesion("admin"), reducedMotion: "reduce" })).newPage();
    await page.goto("/indicadores");
    await page.getByLabel("Periodo", { exact: true }).selectOption("custom");
    await expect(page.getByLabel("Desde")).toBeVisible();
    // «Hasta» noviembre del año pasado, con «Desde» todavía en enero de este año: el inicio se mueve con ella.
    const y = new Date().getFullYear() - 1;
    await page.getByLabel("Hasta").fill(`${y}-11-30`);
    await expect(page).toHaveURL(new RegExp(`desde=${y}-11-30&hasta=${y}-11-30`));
    await expect(page.getByLabel("Periodo", { exact: true })).toHaveValue("custom");
    await page.getByLabel("Desde").fill(`${y}-11-01`);
    await expect(page).toHaveURL(new RegExp(`desde=${y}-11-01&hasta=${y}-11-30`));
    await expect(page.getByLabel("Desde")).toHaveValue(`${y}-11-01`);
    await expect(page.getByLabel("Hasta")).toHaveValue(`${y}-11-30`);
    // Un enlace con las fechas al revés también se lee en orden.
    await page.goto(`/indicadores?periodo=custom&desde=${y}-11-30&hasta=${y}-11-01`);
    await expect(page.getByLabel("Periodo", { exact: true })).toHaveValue("custom");
    await expect(page.getByLabel("Desde")).toHaveValue(`${y}-11-01`);
  });

  test("en el celular, al filtrar o quitar un filtro el tablero que se toca no se mueve de su sitio", async ({ browser }) => {
    subirVentas();
    // Un teléfono: los tableros van uno debajo del otro, y al filtrar cambian de alto los de arriba.
    const page = await (await browser.newContext({ storageState: sesion("admin"), viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: "reduce" })).newPage();
    await page.goto("/indicadores");
    await page.waitForLoadState("networkidle");
    const ventas = page.getByRole("region", { name: "Ventas reales (SAP)" });
    const arriba = async (tablero: Locator) => Math.round((await tablero.boundingBox())!.y);

    // Por asesor: filtrar y volver a tocar para quitar el filtro.
    const asesores = ventas.getByRole("list", { name: "Ventas facturadas por asesor" });
    const tableroAsesores = ventas.locator("[data-tablero]").filter({ has: page.getByRole("list", { name: "Ventas facturadas por asesor" }) });
    await asesores.getByRole("button", { name: /Camila Asesora/ }).scrollIntoViewIfNeeded();
    const y0 = await arriba(tableroAsesores);
    await asesores.getByRole("button", { name: /Camila Asesora/ }).click();
    await expect(ventas.getByRole("button", { name: "Quitar filtro Camila Asesora" })).toBeAttached();
    await expect(ventas.getByTestId("cliente")).toHaveCount(1);
    await expect.poll(() => arriba(tableroAsesores)).toBeGreaterThan(y0 - 4);
    expect(Math.abs((await arriba(tableroAsesores)) - y0)).toBeLessThanOrEqual(3);
    await asesores.getByRole("button", { name: /Camila Asesora/ }).click();
    await expect(ventas.getByRole("button", { name: "Quitar filtro Camila Asesora" })).toHaveCount(0);
    await expect(ventas.getByTestId("cliente")).toHaveCount(3);
    expect(Math.abs((await arriba(tableroAsesores)) - y0)).toBeLessThanOrEqual(3);

    // En el globo: al elegir un país y al volver, su tablero queda encuadrado en la pantalla (el contenido cambia de
    // alto, y si solo se sostuviera su borde se terminaría viendo los tableros que siguen).
    const paises = ventas.getByRole("list", { name: "Ventas facturadas por país" });
    const globo = ventas.getByRole("group", { name: "Mapa de ventas por país" });
    const tableroPaises = ventas.locator("[data-tablero]").filter({ has: page.getByRole("group", { name: "Mapa de ventas por país" }) });
    const encuadrado = async () => {
      const caja = (await tableroPaises.boundingBox())!;
      // Empieza bajo la cabecera, cerca del borde de arriba, y el globo se ve.
      expect(caja.y).toBeGreaterThan(40);
      expect(caja.y).toBeLessThan(330);
      await expect(globo).toBeInViewport({ ratio: 0.6 });
    };
    await paises.getByRole("button", { name: /Panamá/ }).scrollIntoViewIfNeeded();
    await paises.getByRole("button", { name: /Panamá/ }).click();
    await expect(ventas.getByRole("list", { name: "Principales clientes · Panamá" })).toBeVisible();
    await expect(ventas.getByTestId("cliente")).toHaveCount(1);
    await encuadrado();
    await expect(ventas.getByRole("list", { name: "Principales clientes · Panamá" })).toBeInViewport();
    await ventas.getByRole("button", { name: "Volver a América" }).click();
    await expect(ventas.getByTestId("cliente")).toHaveCount(3);
    await encuadrado();
    await page.context().close();
  });
  // Sala de mando: los meses también filtran y cada mes cerrado dice cuánto se facturó en su última semana.
  test("al tocar un mes los demás tableros muestran solo ese mes, y «Carga de fin de mes» mide la última semana", async ({ browser }) => {
    test.skip(hoy.getMonth() === 0, "En enero el mes anterior queda fuera de «Este año».");
    subirVentas();
    const cfg = JSON.parse(readFileSync("test-results/agente-sap-demo.json", "utf8"));
    const previo = `${hoy.getFullYear()}-${String(hoy.getMonth()).padStart(2, "0")}`;
    const ruta = `${cfg.ventasCsvDir}/Ventas SAP ${previo}.csv`;
    const correr = () => execFileSync(process.execPath, ["agente-sap/agente.mjs", "ventas"], {
      encoding: "utf8",
      env: { ...process.env, AGENTE_SAP_CONFIG: "test-results/agente-sap-demo.json", AGENTE_SAP_PASSWORD: cfg.demoSapPassword, AGENTE_CRM_PASSWORD: cfg.demoCrmPassword },
    });
    // El mes anterior: 6 millones el día 5 y 2 millones el día 27 (última semana): 25 % al cierre.
    const fila = (dia: string, factura: number, valor: number) => `${previo}-${dia},x,${hoy.getFullYear()},${factura},Nacional,CENTRO DEL PAIS,Meta,Canal Distribución,LUIS DEMO,CN900100200-67,MAXI S A S ACACIAS,${valor},Detallistas Regional,N/A,BAÑO,PT,`;
    writeFileSync(ruta, `\uFEFF${CSV.split("\n")[0]}\n${fila("05", 9101, 6000000)}\n${fila("27", 9102, 2000000)}\n`);
    correr();
    try {
      const page = await (await browser.newContext({ storageState: sesion("admin"), reducedMotion: "reduce" })).newPage();
      await page.goto("/indicadores");
      const ventas = page.getByRole("region", { name: "Ventas reales (SAP)" });
      await expect(ventas.getByText(/7 facturas · 3 clientes/)).toBeVisible();
      // Con dos meses, la ficha dibuja su línea: continua, sin el atributo que la partía en guiones al estirarse.
      const traza = ventas.locator("path.sala-traza").first();
      await expect(traza).toBeVisible();
      expect(await traza.evaluate((el) => [el.getAttribute("pathLength"), getComputedStyle(el).strokeDasharray])).toEqual([null, "none"]);
      // Al pasar el cursor por la última columna su aviso queda dentro del gráfico, sin barra para desplazar. Se
      // estrecha el gráfico, como cuando el año trae doce meses y cada columna es más angosta que su aviso.
      const ultima = ventas.getByTestId("cifra-columna").last().locator("xpath=..");
      await ultima.evaluate((el) => { el.parentElement!.parentElement!.style.maxWidth = "120px"; });
      await ultima.hover();
      await expect(ultima.getByRole("tooltip")).toBeVisible();
      expect(await ultima.evaluate((el) => {
        const caja = el.parentElement!.parentElement!;
        const sobra = caja.scrollWidth - caja.clientWidth;
        caja.style.maxWidth = "";
        return sobra;
      })).toBeLessThanOrEqual(0);
      await page.mouse.move(0, 0);
      const carga = ventas.getByTestId("carga-fin-de-mes");
      await expect(carga).toContainText("25 %");
      const meses = ventas.locator("button[data-marca], button[data-parcial], button:has(> .chart-crece-y)");
      await expect(meses).toHaveCount(2);
      await meses.first().click();
      await expect(ventas.getByText(/2 facturas · 1 clientes/)).toBeVisible();
      await expect(meses.first()).toHaveAttribute("aria-pressed", "true");
      // El tablero de meses sigue completo y los demás son del mes elegido.
      await expect(meses).toHaveCount(2);
      await expect(ventas.getByRole("list", { name: "Ventas facturadas por canal" }).getByRole("button")).toHaveCount(1);
      await ventas.getByRole("button", { name: /^Quitar filtro / }).first().click();
      await expect(ventas.getByText(/7 facturas · 3 clientes/)).toBeVisible();
      await page.context().close();
    } finally {
      // El mes queda vacío, para no tocar las demás pruebas.
      writeFileSync(ruta, `\uFEFF${CSV.split("\n")[0]}\n`);
      correr();
    }
  });
  // Sala de mando: la salud de la base mide a cada cliente contra su propia frecuencia de compra.
  test("«Salud de la base de clientes» separa al que va al día del que ya dejó pasar una compra", async ({ browser }) => {
    subirVentas();
    const cfg = JSON.parse(readFileSync("test-results/agente-sap-demo.json", "utf8"));
    const correr = () => execFileSync(process.execPath, ["agente-sap/agente.mjs", "ventas"], {
      encoding: "utf8",
      env: { ...process.env, AGENTE_SAP_CONFIG: "test-results/agente-sap-demo.json", AGENTE_SAP_PASSWORD: cfg.demoSapPassword, AGENTE_CRM_PASSWORD: cfg.demoCrmPassword },
    });
    const hace = (n: number) => { const d = new Date(hoy.getFullYear(), hoy.getMonth() - n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
    const fila = (m: string, factura: number, codigo: string, nombre: string) => `${m}-10,x,${m.slice(0, 4)},${factura},Nacional,CENTRO DEL PAIS,Meta,Canal Distribución,LUIS DEMO,${codigo},${nombre},4000000,Detallistas Regional,N/A,BAÑO,PT,`;
    // Los dos compraban cada mes durante seis meses (cada 2 meses, por la regla): «RITMO UNO» hasta hace 2 meses
    // (al día) y «RITMO DOS» hasta hace 4 (se le pasó una compra: en riesgo).
    const rutas: string[] = [];
    for (let n = 2; n <= 9; n++) {
      const m = hace(n), filas: string[] = [];
      if (n <= 7) filas.push(fila(m, 9200 + n, "CN900300400-01", "RITMO UNO S A S"));
      if (n >= 4) filas.push(fila(m, 9300 + n, "CN900500600-01", "RITMO DOS S A S INGENIEROS ARQUITECTOS Y CONSTRUCTORES ASOCIADOS DEL CENTRO"));
      rutas.push(`${cfg.ventasCsvDir}/Ventas SAP ${m}.csv`);
      writeFileSync(rutas.at(-1)!, `﻿${CSV.split("\n")[0]}\n${filas.join("\n")}\n`);
    }
    correr();
    try {
      const page = await (await browser.newContext({ storageState: sesion("admin"), reducedMotion: "reduce" })).newPage();
      await page.goto("/indicadores");
      const salud = page.getByRole("region", { name: "Ventas reales (SAP)" }).getByTestId("salud-clientes");
      await expect(salud).toContainText("50 %");
      await expect(salud.locator("[data-estado=active]")).toContainText("1");
      await expect(salud.locator("[data-estado=risk]")).toContainText("1");
      const lista = salud.getByRole("list", { name: "A quién atender primero" });
      await expect(lista.getByRole("listitem")).toHaveCount(1);
      await expect(lista).toContainText("Ritmo Dos S.A.S.");
      await expect(lista).toContainText("En riesgo");
      await expect(lista).toContainText("Compra cada 2 meses");
      await expect(lista).toContainText("4 meses sin comprar");
      // En celular un nombre largo se corta: no ensancha la tarjeta ni saca las cifras de la pantalla.
      await page.setViewportSize({ width: 390, height: 844 });
      await lista.scrollIntoViewIfNeeded();
      await expect(lista.getByText("en 12 meses")).toBeInViewport({ ratio: 1 });
      expect(await salud.evaluate((el) => [...el.querySelectorAll("*")].every((n) => n.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1))).toBe(true);
      await page.setViewportSize({ width: 1280, height: 720 });
      // Respeta la selección de los demás tableros: con otro canal elegido no queda ningún cliente con ritmo.
      await page.getByRole("region", { name: "Ventas reales (SAP)" }).getByRole("list", { name: "Ventas facturadas por canal" }).getByRole("button", { name: /Constructores/ }).click();
      await expect(salud).toHaveCount(0);
      await page.context().close();
    } finally {
      for (const ruta of rutas) writeFileSync(ruta, `﻿${CSV.split("\n")[0]}\n`);
      correr();
    }
  });

  // Mercado internacional: las cifras se leen en dólares (TRM del día de cada factura) o en pesos, y la meta del
  // exterior se fija en USD y se lee también en pesos a la TRM de presupuesto.
  test("en el mercado internacional las cifras cambian entre USD y COP, y la meta en USD se lee también en pesos", async ({ browser }) => {
    const cfg = JSON.parse(readFileSync("test-results/agente-sap-demo.json", "utf8"));
    const correr = () => execFileSync(process.execPath, ["agente-sap/agente.mjs", "ventas"], {
      encoding: "utf8",
      env: { ...process.env, AGENTE_SAP_CONFIG: "test-results/agente-sap-demo.json", AGENTE_SAP_PASSWORD: cfg.demoSapPassword, AGENTE_CRM_PASSWORD: cfg.demoCrmPassword },
    });
    // La venta al exterior del mes queda con fecha de hoy, que tiene TRM en la demo (4.000): 8 millones son 2.000 dólares.
    const dia = `${mes}-${String(hoy.getDate()).padStart(2, "0")}`;
    const filas = CSV.split("\n");
    writeFileSync(`${cfg.ventasCsvDir}/Ventas SAP ${mes}.csv`, `﻿${[...filas.slice(0, 5), filas[5].replace(`${mes}-01`, dia).replace("4000000", "8000000")].join("\n")}\n`);
    correr();
    const page = await (await browser.newContext({ storageState: sesion("admin"), reducedMotion: "reduce" })).newPage();
    const meta = (campo: string) => page.getByLabel(campo, { exact: true });
    const guardarMetas = async (usd: string, trm: string) => {
      await page.goto("/metas?definir=1");
      await meta("Compañía (total) · Ventas facturadas al exterior (SAP) (USD)").fill(usd);
      await meta(`TRM de presupuesto ${hoy.getFullYear()}`).fill(trm);
      await page.getByRole("button", { name: "Guardar metas" }).click();
      await expect(page.getByText(/meta\(s\) guardada\(s\)/).first()).toBeVisible();
    };
    try {
      await page.goto(`/indicadores?periodo=custom&desde=${dia}&hasta=${dia}&mercado=internacional`);
      const ventas = page.getByRole("region", { name: "Ventas reales (SAP)" });
      const selector = page.getByTestId("selector-moneda");
      // Por defecto, en dólares: todos los tableros y el mapa dicen lo mismo.
      await expect(selector.getByRole("button", { name: "USD" })).toHaveAttribute("aria-pressed", "true");
      await expect(ventas.getByTestId("moneda-cifras")).toContainText("Cifras en USD");
      await expect(ventas.getByTestId("telemetria")).toContainText("Miles USD");
      await expect(cliente(ventas, /Istmo/)).toContainText("US$2 mil");
      await expect(ventas.getByRole("list", { name: "Ventas facturadas por canal" })).toContainText("US$2 mil");
      // «Ventas del periodo» del mapa va con todos sus dígitos, y cada país trae su crecimiento (aquí sin base: una raya).
      await expect(ventas.getByTestId("mapa-franja-total")).toHaveText("US$2,000");
      await abrirMapa(page);
      await expect(ventas.getByTestId("mapa-total")).toHaveText("US$2,000");
      await expect(ventas.getByTestId("mapa-pais")).toHaveCount(1);
      await expect(ventas.getByTestId("mapa-pais-crecimiento")).toHaveText(/^(—|Nuevo|[+−]?\d+ %)$/);
      await cerrarMapa(page);
      await expect(ventas.getByTestId("leyenda-ventas-mes")).toContainText("miles de dólares");
      // En pesos: cambian las cifras de todos los tableros, sin perder lo que se estaba viendo.
      await selector.getByRole("button", { name: "COP" }).click();
      await expect(ventas.getByTestId("moneda-cifras")).toContainText("Cifras en COP");
      await expect(cliente(ventas, /Istmo/)).toContainText("$8 M");
      await expect(ventas.getByTestId("mapa-franja-total")).toHaveText("$8,000,000");
      await expect(ventas.getByTestId("telemetria")).toContainText("Millones COP");
      await expect(page).toHaveURL(/moneda=cop/);
      // La elección se recuerda: sin la moneda en la dirección, vuelve a abrir en pesos.
      await page.goto(`/indicadores?periodo=custom&desde=${dia}&hasta=${dia}&mercado=internacional`);
      await expect(ventas.getByTestId("moneda-cifras")).toContainText("Cifras en COP");
      await selector.getByRole("button", { name: "USD" }).click();
      await expect(cliente(ventas, /Istmo/)).toContainText("US$2 mil");
      // En los demás mercados no hay selector: todo va en pesos.
      await page.goto(`/indicadores?periodo=custom&desde=${dia}&hasta=${dia}`);
      await expect(selector).toHaveCount(0);
      await expect(cliente(ventas, /Istmo/)).toContainText("$8 M");

      // Meta del exterior del mes: 4.000 dólares, con TRM de presupuesto de 3.800 (15,2 millones de pesos).
      await guardarMetas("4,000", "3,800");
      const tarjeta = page.locator("section", { hasText: "Ventas facturadas al exterior (SAP)" }).filter({ hasText: "cumplimiento" });
      await expect(tarjeta).toContainText("US$2 mil");
      await expect(tarjeta).toContainText("US$4 mil");
      const enPesos = tarjeta.getByTestId("meta-en-pesos");
      await expect(enPesos).toContainText("$8 M");
      await expect(enPesos).toContainText("$15.2 M");
      await expect(enPesos).toContainText("3,800");
      await expect(enPesos).toContainText("4,000");
      // En Indicadores, la misión del mercado internacional es esa meta: en dólares o, con COP, a la TRM de presupuesto.
      await page.goto("/indicadores?periodo=this_month&mercado=internacional&moneda=usd");
      const mision = page.getByRole("region", { name: "Meta de ventas" });
      await expect(mision).toContainText("Meta del mercado internacional");
      await expect(mision).toContainText("US$4 mil");
      await expect(mision.getByTestId("meta-usd-cop")).toContainText("3,800");
      await page.goto("/indicadores?periodo=this_month&mercado=internacional&moneda=cop");
      await expect(mision).toContainText("$15.2 M");
      await expect(mision.getByTestId("ritmo-mes")).toContainText("$8 M");

      // El cierre del mes es el pronóstico de la página Pronóstico, no una regla de tres con lo facturado: lleva a
      // ella y, sin mercado elegido, muestra su mismo total.
      const cierre = mision.getByTestId("pronostico-cierre");
      await expect(cierre).toHaveText(/^\$[\d.,]+ M$/);
      await expect(cierre).toHaveAttribute("href", /\/pronostico\?tipo=month&inicio=\d{4}-\d{2}-01&mercado=internacional$/);
      await page.goto("/indicadores?periodo=this_month");
      await expect(cierre).toHaveText(/^\$[\d.,]+ M$/);
      const enIndicadores = (await cierre.innerText()).trim();
      await cierre.click();
      await expect(page).toHaveURL(/\/pronostico\?tipo=month/);
      const enPronostico = (await page.getByTestId("pronostico-real").innerText()).replace(/Millones COP|Million COP/i, "").trim();
      expect(enIndicadores).toBe("$" + enPronostico + " M");
    } finally {
      await guardarMetas("", "").catch(() => {});
      await page.context().close();
      subirVentas();
    }
  });
});
