import { expect, test } from "@playwright/test";
import { irPorMenu, sesion, unico } from "./ayuda";

// Productos: diseño, disponible real de PT-01 (En inventario − Comprometido, de la copia de SAP), su filtro, el
// vistazo al dejar presionada una fila, los kits y «Volver a la lista» con los filtros como se dejaron.
// En la demostración: DEMO-MB-060 tiene 260 − 100 = 160; DEMO-LV-RD, 45 − 60 = −15 (el CRM lo escribe «(15)»); los demás, 50.

test.use({ storageState: sesion("admin") });

const fila = (page: import("@playwright/test").Page, referencia: string) => page.getByRole("row").filter({ hasText: referencia });

test("la lista muestra el disponible, se filtra con un clic y «Volver a la lista» conserva los filtros", async ({ page }) => {
  await page.goto("/productos");
  await expect(page.getByRole("columnheader", { name: "Disponible PT-01" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Diseño del producto" })).toBeVisible();
  await expect(fila(page, "DEMO-MB-060").getByText("160", { exact: true })).toBeVisible();
  await expect(fila(page, "DEMO-LV-RD").getByText("(15)", { exact: true })).toBeVisible();

  // «Con disponible»: solo los que tienen disponible real mayor que cero.
  await page.getByRole("link", { name: "Con disponible" }).click();
  await expect(page).toHaveURL(/available_qty/);
  await expect(fila(page, "DEMO-MB-060")).toBeVisible();
  await expect(fila(page, "DEMO-LV-RD")).toHaveCount(0);
  const filtrada = page.url();

  // Entrar a un producto y volver: la lista queda como estaba.
  await fila(page, "DEMO-MB-060").getByRole("link").first().click();
  await expect(page).toHaveURL(/\/productos\/[0-9a-f-]{36}/);
  await page.getByRole("link", { name: "Volver a la lista" }).click();
  await expect(page).toHaveURL(filtrada);
  await expect(fila(page, "DEMO-LV-RD")).toHaveCount(0);

  // Entrar por el menú del módulo empieza de cero, y desde ahí «Volver» ya no trae el filtro.
  await irPorMenu(page, "Ventas", "Productos");
  await expect(page).toHaveURL(/\/productos$/);
  await expect(fila(page, "DEMO-LV-RD")).toBeVisible();
  await fila(page, "DEMO-LV-RD").getByRole("link").first().click();
  await expect(page).toHaveURL(/\/productos\/[0-9a-f-]{36}/);
  await expect(page.getByRole("link", { name: "Volver a la lista" })).toHaveAttribute("href", "/productos");
  // El botón se quita con otro clic.
  await page.goto(filtrada);
  await page.getByRole("link", { name: "Con disponible" }).click();
  await expect(page).not.toHaveURL(/available_qty/);
});

test("Tipo TOC: se ve en la lista, se filtra con un clic y se cambia en la ficha", async ({ page }) => {
  await page.goto("/productos");
  await expect(page.getByRole("columnheader", { name: "Tipo TOC" })).toBeVisible();
  await expect(fila(page, "DEMO-MB-060").getByText("De Línea", { exact: true })).toBeVisible();
  const toc = page.getByRole("group", { name: "Tipo TOC" });
  // «De Línea»: salen los de entrega rápida; ni el de sobre pedido ni los que no están clasificados.
  await toc.getByRole("link", { name: "De Línea" }).click();
  await expect(page).toHaveURL(/toc_type/);
  await expect(fila(page, "DEMO-MB-060")).toBeVisible();
  await expect(fila(page, "DEMO-MB-100")).toHaveCount(0);
  await expect(fila(page, "DEMO-LV-RC")).toHaveCount(0);
  // «Sobre Pedido» reemplaza al anterior, y otro clic lo quita.
  await toc.getByRole("link", { name: "Sobre Pedido" }).click();
  await expect(fila(page, "DEMO-MB-100")).toBeVisible();
  await expect(fila(page, "DEMO-MB-060")).toHaveCount(0);
  await toc.getByRole("link", { name: "Sobre Pedido" }).click();
  await expect(page).not.toHaveURL(/toc_type/);
  await expect(fila(page, "DEMO-MB-060")).toBeVisible();

  // En la ficha se elige de una lista de dos valores.
  await page.goto("/productos?q=DEMO-LV-RC");
  await fila(page, "DEMO-LV-RC").getByRole("link").first().click();
  await page.getByRole("link", { name: "Editar" }).first().click();
  await page.getByLabel("Tipo TOC").selectOption("Sobre Pedido");
  await page.getByRole("button", { name: "Guardar" }).first().click();
  await expect(page.getByText("Sobre Pedido", { exact: true }).first()).toBeVisible();
  // Se deja como estaba para las demás pruebas.
  await page.getByRole("link", { name: "Editar" }).first().click();
  await page.getByLabel("Tipo TOC").selectOption("");
  await page.getByRole("button", { name: "Guardar" }).first().click();
  await expect(page).toHaveURL(/\/productos\/[0-9a-f-]{36}$/);
});

test("dejar presionado un producto muestra su disponible y sus precios sin entrar a la ficha", async ({ page }) => {
  await page.goto("/productos?q=DEMO-MB-060");
  const enlace = fila(page, "DEMO-MB-060").getByRole("link").first();
  const caja = (await enlace.boundingBox())!;
  await page.mouse.move(caja.x + 12, caja.y + caja.height / 2);
  await page.mouse.down();
  const vistazo = page.getByRole("dialog", { name: /Disponible y precios de/ });
  await expect(vistazo).toBeVisible();
  await page.mouse.up();
  // Soltar no navega: sigue en la lista, con la tarjeta abierta.
  await expect(page).toHaveURL(/\/productos\?q=DEMO-MB-060/);
  await expect(vistazo).toContainText("Disponible PT-01");
  await expect(vistazo).toContainText("160");
  // La tarjeta sale del producto presionado: queda justo debajo de su fila (resaltada), a la altura del puntero.
  await expect(fila(page, "DEMO-MB-060")).toHaveAttribute("data-peek", "");
  const filaCaja = (await fila(page, "DEMO-MB-060").boundingBox())!;
  const tarjeta = (await vistazo.boundingBox())!;
  expect(Math.abs(tarjeta.y - (filaCaja.y + filaCaja.height))).toBeLessThan(16);
  expect(tarjeta.x).toBeLessThanOrEqual(caja.x + 12);
  expect(tarjeta.x + tarjeta.width).toBeGreaterThan(caja.x + 12);
  await expect(vistazo.getByRole("listitem").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(vistazo).toBeHidden();
  // Un clic corto sí entra a la ficha.
  await enlace.click();
  await expect(page).toHaveURL(/\/productos\/[0-9a-f-]{36}/);
  // Con teclado o ratón, el botón de información abre la misma tarjeta.
  await page.goto("/productos?q=DEMO-LV-RD");
  await fila(page, "DEMO-LV-RD").getByRole("button", { name: /Ver disponible y precios de/ }).click();
  await expect(vistazo).toContainText("(15)");
});

test("Diseño del producto: lista propia, columna y búsqueda; el kit dice cuántos kits completos salen", async ({ page }) => {
  const guardar = () => page.locator("main").getByRole("button", { name: /^Guardar/ }).click();
  const diseno = unico("Honolulu");
  await page.goto("/configuracion/listas?objeto=products");
  const tarjeta = page.locator("#lista-design");
  await expect(tarjeta.getByRole("heading", { name: /Diseño del producto/ })).toBeVisible();
  await tarjeta.getByLabel("Nuevo valor").fill(diseno);
  await tarjeta.getByRole("button", { name: "Agregar", exact: true }).click();
  await expect(tarjeta.getByText(diseno)).toBeVisible();

  const nombre = unico("Hidromasaje básica");
  await page.goto("/productos/nuevo");
  await page.getByLabel(/Nombre del producto/).fill(nombre);
  await page.locator("#f-design").selectOption({ label: diseno });
  await guardar();
  await expect(page.getByRole("heading", { level: 1, name: nombre })).toBeVisible();
  await page.goto(`/productos?q=${encodeURIComponent(diseno)}`);
  await expect(fila(page, nombre).getByText(diseno, { exact: true })).toBeVisible();

  // Kit con 1 mueble de 60 (160 disponibles) y 2 muebles de 80 (50): salen 25 kits y el de 80 es el que limita.
  const kit = unico("Kit de prueba disponible");
  await page.goto("/productos/nuevo");
  await page.getByLabel(/Nombre del producto/).fill(kit);
  await page.getByLabel("Referencia").fill(`KITD-${Date.now().toString(36).toUpperCase()}`);
  await page.getByLabel("Kit", { exact: true }).check();
  await guardar();
  await expect(page.getByRole("heading", { level: 1, name: kit })).toBeVisible();
  const ficha = page.url().split("?")[0];
  const componentes = page.locator("section").filter({ has: page.getByRole("heading", { name: /Componentes del kit/ }) });
  const agregar = async (referencia: string, cantidad?: string) => {
    await expect(async () => {
      await componentes.locator("#kit-comp").fill(referencia);
      await page.getByRole("option", { name: new RegExp(referencia) }).first().click({ timeout: 2000 });
    }).toPass();
    if (cantidad) await componentes.locator("#kit-qty").fill(cantidad);
    await componentes.getByRole("button", { name: "Agregar" }).click();
    await expect(componentes.getByText(referencia).first()).toBeVisible();
  };
  await agregar("DEMO-MB-060");
  await agregar("DEMO-MB-080", "2");
  await page.goto(`${ficha}?tab=sap`);
  const disponible = page.locator("section").filter({ has: page.getByRole("heading", { name: "Disponible del kit" }) });
  await expect(disponible.getByTestId("kit-disponible")).toHaveText("25");
  await expect(disponible.getByRole("row").filter({ hasText: "DEMO-MB-080" })).toContainText("Limita");
  await expect(disponible.getByRole("row").filter({ hasText: "DEMO-MB-060" })).toContainText("160");
  // Con un componente sin disponible (−15), no sale ningún kit.
  await page.goto(ficha);
  await agregar("DEMO-LV-RD");
  await page.goto(`${ficha}?tab=sap`);
  await expect(disponible.getByTestId("kit-disponible")).toHaveText("0");
  await page.goto(`/productos?q=${encodeURIComponent(kit)}`);
  await expect(fila(page, kit).getByText("0", { exact: true })).toBeVisible();
});

test("selección de productos: se arma navegando el catálogo y se convierte en cotización con los precios del cliente", async ({ page }) => {
  await page.goto("/productos?q=DEMO-MB-0");
  await expect(page.getByRole("button", { name: /^Selección/ })).toHaveCount(0);
  await fila(page, "DEMO-MB-060").hover();
  await fila(page, "DEMO-MB-060").getByRole("button", { name: /Agregar a la selección/ }).click();
  await fila(page, "DEMO-MB-080").hover();
  await fila(page, "DEMO-MB-080").getByRole("button", { name: /Agregar a la selección/ }).click();
  await expect(page.getByTestId("seleccion-cuenta")).toHaveText("2");
  // La selección sigue ahí al entrar a un producto, y desde su ficha también se agrega.
  await page.goto("/productos?q=DEMO-DU-090");
  await fila(page, "DEMO-DU-090").getByRole("link").first().click();
  await expect(page).toHaveURL(/\/productos\/[0-9a-f-]{36}/);
  await page.getByRole("button", { name: /Agregar a la selección/ }).click();
  await expect(page.getByTestId("seleccion-cuenta")).toHaveText("3");

  await page.getByRole("button", { name: /^Selección/ }).click();
  const panel = page.getByRole("dialog", { name: "Productos seleccionados" });
  await expect(panel.getByRole("listitem")).toHaveCount(3);
  await panel.getByLabel(/Cantidad de Mueble de baño flotante 60 cm/).fill("4");
  await panel.getByRole("button", { name: /Quitar de la selección: Plato de ducha/ }).click();
  await expect(panel.getByRole("listitem")).toHaveCount(2);
  await panel.getByRole("link", { name: "Convertir en cotización" }).click();

  // El formulario normal de cotización avisa qué entra; al guardar quedan las líneas con el precio de la lista del cliente.
  await expect(page).toHaveURL(/\/cotizaciones\/nueva\?seleccion=1/);
  await page.waitForLoadState("networkidle");
  const aviso = page.getByRole("region", { name: "Productos seleccionados" });
  await expect(aviso).toContainText("Mueble de baño flotante 60 cm");
  await expect(aviso).toContainText("× 4");
  await page.getByLabel(/Nombre de la cotización/).fill(unico("Cotización desde selección"));
  const cuenta = page.getByLabel(/^Cuenta/);
  await cuenta.fill("Casa Viva");
  await page.getByRole("option", { name: /Casa Viva/i }).first().click();
  await page.locator("main").getByRole("button", { name: /^Guardar/ }).click();
  await expect(page).toHaveURL(/\/cotizaciones\/[0-9a-f-]{36}\?seleccion=2/);
  await expect(page.getByText("Se agregaron 2 productos de tu selección")).toBeVisible();
  const linea = (ref: string) => page.getByRole("listitem").filter({ hasText: ref });
  await expect(linea("DEMO-MB-060").getByLabel("Cantidad")).toHaveValue("4");
  await expect(linea("DEMO-MB-060").getByLabel("Precio unitario")).toHaveValue("960,000");
  await expect(linea("DEMO-MB-080")).toBeVisible();
  // La selección quedó vacía.
  await page.goto("/productos");
  await expect(page.getByRole("button", { name: /^Selección/ })).toHaveCount(0);
});

test("ajuste masivo de precios: vista previa, confirmación escrita, registro y deshacer; solo administradores", async ({ page, browser }) => {
  // Sobre lo que muestra la lista filtrada: un solo producto.
  await page.goto("/productos?q=DEMO-HM-002");
  await page.getByRole("link", { name: "Ajustar precios" }).click();
  await expect(page).toHaveURL(/\/productos\/ajustar-precios\?q=DEMO-HM-002/);
  await expect(page.getByTestId("productos-elegidos")).toHaveText("1");
  const lista = page.getByRole("listitem").filter({ hasText: "Lista estándar COP" }).first();
  await lista.getByRole("textbox").fill("10");
  await page.getByRole("button", { name: "Ver vista previa" }).click();
  const previa = page.getByRole("region", { name: "Vista previa" });
  await expect(previa).toContainText("Todavía no se ha cambiado nada.");
  await expect(previa).toContainText("+10%");
  await expect(previa.getByRole("row").filter({ hasText: "DEMO-HM-002" })).toBeVisible();
  const celdas = previa.getByRole("row").filter({ hasText: "DEMO-HM-002" }).getByRole("cell");
  const antes = Number((await celdas.nth(1).innerText()).replace(/[^\d]/g, ""));
  const despues = Number((await celdas.nth(2).innerText()).replace(/[^\d]/g, ""));
  expect(despues).toBe(Math.round((antes * 1.1) / 1000) * 1000);

  // Sin la palabra de confirmación no aplica.
  await page.getByRole("button", { name: "Aplicar ajuste" }).click();
  await expect(page.getByText("Para aplicar, escribe AJUSTAR en la casilla de confirmación.")).toBeVisible();
  // Si se cambia el porcentaje, hay que volver a ver la vista previa.
  await lista.getByRole("textbox").fill("12");
  await expect(page.getByRole("button", { name: "Aplicar ajuste" })).toHaveCount(0);
  await lista.getByRole("textbox").fill("10");
  await page.getByRole("button", { name: "Ver vista previa" }).click();
  await page.getByLabel("Para aplicar, escribe AJUSTAR").fill("ajustar");
  await page.getByRole("button", { name: "Aplicar ajuste" }).click();
  await expect(page.getByText("Ajuste aplicado.")).toBeVisible();
  const registro = page.getByRole("listitem").filter({ hasText: "Lista estándar COP +10%" }).first();
  await expect(registro).toContainText("1 productos");

  // El precio cambió en el producto; deshacer lo devuelve.
  const precioEnFicha = async () => {
    await page.goto("/productos?q=DEMO-HM-002");
    await fila(page, "DEMO-HM-002").getByRole("link").first().click();
    return page.getByRole("listitem").filter({ hasText: "Lista estándar COP" }).getByRole("textbox").inputValue();
  };
  expect(Number((await precioEnFicha()).replace(/[^\d]/g, ""))).toBe(despues);
  await page.goto("/productos/ajustar-precios");
  await page.getByRole("listitem").filter({ hasText: "Lista estándar COP +10%" }).first().getByRole("button", { name: "Deshacer" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Deshacer" }).click();
  await expect(page.getByText("Deshecho").first()).toBeVisible();
  expect(Number((await precioEnFicha()).replace(/[^\d]/g, ""))).toBe(antes);

  // Una asesora no ve el botón ni entra a la pantalla.
  const asesora = await (await browser.newContext({ storageState: sesion("asesora") })).newPage();
  await asesora.goto("/productos");
  await expect(asesora.getByRole("link", { name: "Ajustar precios" })).toHaveCount(0);
  await asesora.goto("/productos/ajustar-precios");
  await expect(asesora).toHaveURL(/\/productos$/);
  await asesora.context().close();
});

test("la ficha de SAP del producto muestra como cifras principales las de PT-01, no la suma de todas las bodegas", async ({ page }) => {
  // DEMO-MB-060: PT-01 tiene 260 en inventario y 100 comprometidas (160); con BOG-CD suman 340 y 120.
  await page.goto("/productos?q=DEMO-MB-060");
  await fila(page, "DEMO-MB-060").getByRole("link").first().click();
  await page.getByRole("tab", { name: "SAP" }).click();
  const cifra = (titulo: string) => page.locator("div").filter({ has: page.getByText(titulo, { exact: true }) }).last();
  await expect(cifra("En inventario · PT-01")).toContainText("260");
  await expect(cifra("Comprometido con clientes · PT-01")).toContainText("100");
  await expect(cifra("Disponible real · PT-01")).toContainText("160");
  await expect(page.getByTestId("sap-otras-bodegas")).toContainText("Sumando todas las bodegas: 340 en inventario y 120 comprometidas");
  await expect(page.getByRole("row").filter({ hasText: "PT-01" })).toContainText("Disponible real");
});

test("precios en Productos: se elige la lista, aparece la columna y la selección suma con esos precios", async ({ page }) => {
  await page.goto("/productos?q=DEMO-MB-0");
  // Con varias listas posibles y ninguna elegida, no hay columna de precio: un aviso invita a elegir.
  await expect(page.getByTestId("precios-aviso")).toBeVisible();
  await expect(page.getByRole("columnheader", { name: /^Precio/ })).toHaveCount(0);
  await page.getByTestId("precios-selector").click();
  await page.getByRole("dialog", { name: "Elegir lista de precios" }).getByRole("button", { name: /Lista estándar COP/ }).click();
  await expect(page).toHaveURL(/lista=[0-9a-f-]{36}/);
  await expect(page.getByTestId("precios-aviso")).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: /^Precio/ })).toContainText("antes de IVA");
  await expect(fila(page, "DEMO-MB-060").getByTestId("precio")).toHaveText("$1,250,000");

  // La selección muestra el total con esa lista, y el panel lo desglosa.
  await fila(page, "DEMO-MB-060").hover();
  await fila(page, "DEMO-MB-060").getByRole("button", { name: /Agregar a la selección/ }).click();
  await fila(page, "DEMO-MB-080").hover();
  await fila(page, "DEMO-MB-080").getByRole("button", { name: /Agregar a la selección/ }).click();
  await expect(page.getByTestId("seleccion-total")).toHaveText("$2,740,000");
  await page.getByRole("button", { name: /^Selección/ }).click();
  const panel = page.getByRole("dialog", { name: "Productos seleccionados" });
  await expect(panel.getByTestId("seleccion-lista")).toContainText("Lista estándar COP");
  await expect(panel.getByTestId("seleccion-totales")).toContainText("Subtotal antes de IVA");
  await expect(panel.getByTestId("seleccion-totales")).toContainText("$3,260,600");
  await panel.getByRole("button", { name: "Vaciar" }).click();

  // La elección se recuerda al volver a Productos, y «Solo con precio» filtra por esa lista.
  await page.goto("/productos?q=DEMO-MB-0");
  await expect(page).toHaveURL(/lista=[0-9a-f-]{36}/);
  await page.getByRole("link", { name: "Solo con precio" }).click();
  await expect(page).toHaveURL(/conprecio=1/);
  await expect(fila(page, "DEMO-MB-060").getByTestId("precio")).toHaveText("$1,250,000");
});
