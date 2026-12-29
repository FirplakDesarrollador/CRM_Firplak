import { expect, test, type Page } from "@playwright/test";
import { activarPush, pushRecibidos, sesion, unico, usarPushSimulado } from "./ayuda";

/** Elige una opción en un campo de relación con búsqueda. */
async function buscarYElegir(page: Page, campo: string | RegExp, texto: string) {
  const entrada = page.getByLabel(campo);
  await entrada.fill(texto);
  await page.getByRole("option", { name: new RegExp(texto, "i") }).first().click();
}

const guardar = (page: Page) => page.locator("main").getByRole("button", { name: /^Guardar/ }).click();

test.describe("administrador", () => {
  test.use({ storageState: sesion("admin") });

  test("crea una cuenta, aparece en la lista y el Código SAP no se repite", async ({ page }) => {
    const nombre = unico("Constructora Prueba");
    const codigo = `T${Date.now().toString(36).toUpperCase()}`;
    await page.goto("/cuentas/nueva");
    await page.getByLabel(/Nombre de la cuenta/).fill(nombre);
    await page.getByLabel(/Código SAP/).fill(codigo.toLowerCase());
    await page.locator("#f-industry").selectOption({ label: "Canal Constructores" });
    // Los números (no solo el dinero) agrupan miles al escribir y se guardan bien.
    await page.locator("#f-employees").click();
    await page.keyboard.type("2500");
    await expect(page.locator("#f-employees")).toHaveValue("2,500");
    await guardar(page);
    await expect(page.getByRole("heading", { level: 1, name: nombre })).toBeVisible();
    await page.getByRole("tab", { name: "Detalles" }).click();
    await expect(page.getByText(codigo, { exact: true }).first()).toBeVisible();
    await expect(page.getByText("2,500", { exact: true }).first()).toBeVisible();

    await page.goto(`/cuentas?q=${encodeURIComponent(nombre)}`);
    await expect(page.getByRole("link", { name: nombre })).toBeVisible();

    await page.goto("/cuentas/nueva");
    await page.getByLabel(/Nombre de la cuenta/).fill(unico("Otra con el mismo código"));
    await page.getByLabel(/Código SAP/).fill(codigo);
    await page.locator("#f-industry").selectOption({ label: "Canal Constructores" });
    await guardar(page);
    await expect(page).toHaveURL(/\/cuentas\/nueva/);
    await expect(page.getByText(/ya (existe|está|tiene)|repit|otra cuenta/i).first()).toBeVisible();
  });

  test("un cliente del exterior se guarda sin NIT; uno nacional lo exige", async ({ page }) => {
    for (const mercado of ["Internacional", "Nacional"]) {
      await page.goto("/cuentas/nueva");
      await page.getByLabel(/Nombre de la cuenta/).fill(unico(`Cliente ${mercado}`));
      await expect(async () => {
        await page.locator("#f-account_type").selectOption({ label: "Cliente" });
        await page.locator("#f-market").selectOption({ label: mercado });
        await page.locator("#f-industry").selectOption({ label: "Canal Distribución" });
        await expect(page.locator("#f-market")).toHaveValue(mercado, { timeout: 1000 });
      }).toPass();
      await guardar(page);
      if (mercado === "Internacional") {
        await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);
      } else {
        await expect(page.getByText("Las cuentas de tipo Cliente requieren NIT.").first()).toBeVisible();
        await expect(page).toHaveURL(/\/cuentas\/nueva/);
      }
    }
  });

  test("crea una oportunidad en una cuenta y la ve en el pipeline", async ({ page }) => {
    const nombre = unico("Torre de prueba");
    await page.goto("/oportunidades/nueva");
    await page.getByLabel(/Nombre de la oportunidad/).fill(nombre);
    await buscarYElegir(page, /^Cuenta/, "Casa Viva");
    // La categoría de pronóstico la pone la etapa: el formulario no la pide.
    await expect(page.locator('[name="forecast_category"]')).toHaveCount(0);
    // Casa Viva es del Canal Distribución: solo se ofrecen las etapas de su pipeline.
    await expect(page.getByText("Pipeline del Canal Distribución · Nacional: Distribución y retail.")).toBeVisible();
    await expect(page.getByLabel(/Etapa/).locator("option", { hasText: "Prospección" })).toHaveCount(0);
    await page.getByLabel(/Etapa/).selectOption({ label: "Contacto inicial (10%)" });
    // El valor agrupa miles mientras se escribe; el punto es el decimal y la coma del teclado del iPhone también.
    const valor = page.getByLabel(/Valor/);
    await valor.click();
    await page.keyboard.type("1500,75");
    await expect(valor).toHaveValue("1,500.75");
    await valor.fill("");
    await page.keyboard.type("150000000");
    await expect(valor).toHaveValue("150,000,000");
    // Al borrar una cifra el formato se rehace; borrar justo tras una coma de miles borra la cifra anterior.
    await page.keyboard.press("Backspace");
    await expect(valor).toHaveValue("15,000,000");
    await page.keyboard.type("0");
    await expect(valor).toHaveValue("150,000,000");
    await page.keyboard.press("ArrowLeft", { delay: 20 });
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Backspace");
    await expect(valor).toHaveValue("15,000,000");
    await page.keyboard.type("0");
    await expect(valor).toHaveValue("150,000,000");
    await guardar(page);
    await expect(page.getByRole("heading", { level: 1, name: nombre })).toBeVisible();
    await expect(page.getByRole("link", { name: "Almacenes Casa Viva" }).first()).toBeVisible();
    const ficha = page.url();

    await page.goto("/oportunidades/pipeline");
    await page.getByLabel("Pipeline", { exact: true }).selectOption({ label: "Canal Distribución · Nacional · Distribución y retail" });
    await expect(page.getByText(nombre).first()).toBeVisible();

    // «Marcar ganada» pide confirmación; ganada, ya no ofrece «Marcar perdida».
    await page.goto(ficha);
    await page.getByRole("button", { name: "Marcar ganada" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Volver" }).click();
    await expect(page.getByRole("button", { name: "Marcar perdida" })).toBeVisible();
    await page.getByRole("button", { name: "Marcar ganada" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Marcar ganada" }).click();
    await expect(page.getByRole("button", { name: "Ganada" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Marcar perdida" })).toHaveCount(0);
  });

  test("una cotización sin oportunidad crea la suya en el pipeline del canal, factura a la cuenta y usa la lista propia del cliente", async ({ page }) => {
    const nombre = unico("Cotización canal");
    await page.goto("/cotizaciones/nueva");
    await page.waitForLoadState("networkidle");
    await page.getByLabel(/Nombre de la cotización/).fill(nombre);
    await buscarYElegir(page, /^Cuenta/, "Casa Viva");
    // Las condiciones de pago vienen de la cuenta y no se editan; la cotización ya no pide direcciones (van en el pedido)…
    await expect(page.locator("#f-payment_terms")).toHaveValue("60 días");
    await expect(page.locator("#f-billing_address")).toHaveCount(0);
    await expect(page.locator("#f-shipping_address")).toHaveCount(0);
    // …pero sí la ciudad de entrega: se propone la de la cuenta y se cambia si el despacho va al cliente final.
    await expect(page.locator("#f-delivery_city")).toHaveValue("Bogotá");
    await page.locator("#f-delivery_city").fill("Funza");
    await page.getByLabel("Entrega a cliente final").check();
    await page.locator("#f-end_customer_name").fill("Bodega del cliente final");
    await page.getByLabel("Observaciones").fill("Precios sujetos a disponibilidad.\nIncluye instalación en obra.");
    await guardar(page);
    await expect(page).toHaveURL(/\/cotizaciones\/[0-9a-f-]{36}/);
    const cotizacion = page.url().split("?")[0];

    // Un producto codificado del cliente toma su precio; uno no codificado, el de la lista del canal, marcado.
    for (const ref of ["DEMO-MB-060", "DEMO-CO-240"]) {
      await expect(async () => {
        await page.locator("#ql-product").fill(ref);
        await page.getByRole("option", { name: new RegExp(ref) }).first().click({ timeout: 2000 });
      }).toPass();
      await page.getByRole("button", { name: "Agregar" }).click();
      await expect(page.getByText(ref).first()).toBeVisible();
    }
    const fila = (ref: string) => page.getByRole("listitem").filter({ hasText: ref });
    await expect(fila("DEMO-MB-060").getByLabel("Precio unitario")).toHaveValue("960,000");
    await expect(fila("DEMO-MB-060").getByText("No codificado")).toHaveCount(0);
    await expect(fila("DEMO-CO-240").getByLabel("Precio unitario")).toHaveValue("5,248,000");
    await expect(fila("DEMO-CO-240").getByText("No codificado").filter({ visible: true })).toBeVisible();

    // Precio unitario neto: el unitario después del descuento. Sigue lo que se escribe, antes de guardar.
    const neto = fila("DEMO-MB-060").getByTestId("unitario-neto");
    await expect(neto).toContainText("$960,000");
    await fila("DEMO-MB-060").getByLabel("Descuento %").fill("10");
    await expect(neto).toContainText("$864,000");
    await fila("DEMO-MB-060").getByLabel("Descuento %").fill("0");
    await expect(neto).toContainText("$960,000");

    // Cada título queda sobre su columna, tanto en las líneas como en el formulario de agregar.
    const borde = async (l: ReturnType<Page["locator"]>) => {
      const caja = await l.boundingBox();
      return caja ? Math.round(caja.x + caja.width) : NaN;
    };
    const titulos = page.locator("section", { hasText: "Productos cotizados" }).locator(":scope > div.hidden > span");
    for (const [titulo, enLinea, alAgregar] of [
      ["Cantidad", "Cantidad", "#ql-qty"],
      ["Precio unit.", "Precio unitario", "#ql-price"],
      ["Desc. %", "Descuento %", "#ql-disc"],
    ] as const) {
      const derecho = await borde(titulos.filter({ hasText: titulo }));
      expect(await borde(fila("DEMO-MB-060").getByLabel(enLinea))).toBe(derecho);
      expect(await borde(page.locator(alAgregar))).toBe(derecho);
    }

    // Cantidad, precio opcional y descuento son cifras cortas: título y dato centrados.
    for (const id of ["#ql-qty", "#ql-price", "#ql-disc"]) await expect(page.locator(id)).toHaveCSS("text-align", "center");
    await expect(fila("DEMO-MB-060").getByLabel("Cantidad")).toHaveCSS("text-align", "center");
    await expect(fila("DEMO-MB-060").getByLabel("Descuento %")).toHaveCSS("text-align", "center");

    // Cantidad y descuento también agrupan y usan punto decimal al escribir (sin guardar: los totales no cambian).
    const cantidad = fila("DEMO-MB-060").getByLabel("Cantidad");
    await cantidad.fill("");
    await cantidad.click();
    await page.keyboard.type("1500");
    await expect(cantidad).toHaveValue("1,500");
    const descuento = fila("DEMO-MB-060").getByLabel("Descuento %");
    await descuento.fill("");
    await descuento.click();
    await page.keyboard.type("12,5");
    await expect(descuento).toHaveValue("12.5");
    // Con cambios sin guardar, el «Guardar» de esa línea se resalta; el de las demás sigue discreto.
    await expect(fila("DEMO-MB-060").getByRole("button", { name: "Guardar" })).toHaveClass(/btn-primary/);
    await expect(fila("DEMO-CO-240").getByRole("button", { name: "Guardar" })).not.toHaveClass(/btn-primary/);

    await page.getByRole("tab", { name: "Detalles" }).click();
    await expect(page.getByText("Casa Viva 2026").first()).toBeVisible();
    await expect(page.getByText("Bodega del cliente final").first()).toBeVisible();
    await expect(page.getByText("Funza", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("60 días").first()).toBeVisible();

    // La oportunidad nueva lleva el nombre de la cotización, está en el pipeline del canal y vale lo cotizado.
    // (los nombres de oportunidad se guardan con mayúscula inicial en cada palabra)
    await page.getByRole("link", { name: new RegExp(nombre.split(" ").slice(-1)[0], "i") }).first().click();
    await expect(page).toHaveURL(/\/oportunidades\/[0-9a-f-]{36}/);
    await expect(page.getByText("Distribución y retail").first()).toBeVisible();
    await expect(page.getByText("$6,208,000").first()).toBeVisible();

    // El PDF distingue la dirección de facturación de la entrega (ciudad y cliente final) y lleva las observaciones con su título.
    await page.goto(cotizacion.replace("/cotizaciones/", "/imprimir/cotizacion/"));
    const bloque = (titulo: string) => page.locator("section > div, section").filter({ has: page.getByText(titulo, { exact: true }) }).last();
    await expect(bloque("Dirección de facturación")).toContainText("Av. Boyacá");
    await expect(bloque("Entrega")).toContainText("Ciudad: Funza");
    await expect(bloque("Entrega")).toContainText("Cliente final: Bodega del cliente final");
    await expect(bloque("Observaciones")).toContainText("Precios sujetos a disponibilidad.");
    await expect(bloque("Observaciones")).toContainText("Incluye instalación en obra.");
    await expect(page.getByText("Condiciones de pago: 60 días")).toBeVisible();
  });

  test("el precio por lista agrupa miles al escribir, usa punto decimal y conserva el valor guardado", async ({ page }) => {
    await page.goto("/productos?q=DEMO-AC-ESP");
    await page.getByRole("link", { name: /DEMO-AC-ESP|Accesorio|espejo/i }).first().click();
    await expect(page).toHaveURL(/\/productos\/[0-9a-f-]{36}/);
    await page.waitForLoadState("networkidle");
    const precio = page.getByLabel("Precio en Lista estándar COP");
    await precio.fill("");
    await expect(precio).toHaveValue("");
    await precio.click();
    await page.keyboard.type("1234567,5");
    await expect(precio).toHaveValue("1,234,567.5");
    const fila = page.getByRole("listitem").filter({ has: precio });
    await fila.getByRole("button", { name: /^(Guardar|Agregar)$/ }).click();
    await expect(fila.getByText("Precio guardado")).toBeVisible();
    await expect(fila.getByText("$1,234,568")).toBeVisible();
    // Tras guardar, el campo muestra el precio nuevo (no vuelve al anterior).
    await expect(precio).toHaveValue("1,234,567.5");
  });

  test("en listas y pestañas, cada título de columna queda alineado con su dato", async ({ page }) => {
    /** Desfase en píxeles entre el texto de cada título y el de su dato en la primera fila, según la alineación. */
    const desfases = () => page.evaluate(() => {
      const caja = (el: Element) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect(); };
      const tabla = [...document.querySelectorAll("table")].find((t) => (t as HTMLElement).offsetParent && t.querySelector("tbody tr td + td"))!;
      const tds = [...tabla.querySelector("tbody tr")!.children];
      return [...tabla.querySelectorAll("thead th")].flatMap((th, i) => {
        const td = tds[i];
        if (!td?.textContent?.trim() || !th.textContent?.trim()) return [];
        const a = getComputedStyle(th).textAlign.replace("start", "left").replace("end", "right");
        const b = getComputedStyle(td).textAlign.replace("start", "left").replace("end", "right");
        const h = caja(th), d = caja(td);
        const px = a === "right" ? h.right - d.right : a === "center" ? (h.left + h.right - d.left - d.right) / 2 : h.left - d.left;
        // Tras una columna de cifras (a la derecha), la siguiente no queda pegada: al menos 40 px entre textos.
        const previo = tds[i - 1];
        const aire = previo && getComputedStyle(previo).textAlign === "right" && b !== "right" ? d.left - caja(previo).right : Infinity;
        if (aire < 40) return [`${th.textContent.trim()}: pegada a la cifra anterior (${Math.round(aire)}px)`];
        return a !== b || Math.abs(px) > 1 ? [`${th.textContent.trim()}: ${a}/${b} ${Math.round(px)}px`] : [];
      });
    });
    for (const url of ["/inicio", "/oportunidades", "/cotizaciones", "/pedidos"]) {
      await page.goto(url);
      await expect(page.locator("tbody tr").first()).toBeVisible();
      expect(await desfases(), url).toEqual([]);
    }
    // Pestaña Cotizaciones dentro de una oportunidad (montos a la derecha, Sí/No al centro).
    await page.goto("/cotizaciones");
    await page.getByRole("link", { name: "COT-1002" }).click();
    await page.locator("main a[href^='/oportunidades/']").first().click();
    await page.getByRole("tab", { name: /Cotizaciones/ }).click();
    await expect(page.getByRole("columnheader", { name: "Total neto" })).toBeVisible();
    expect(await desfases()).toEqual([]);
  });

  test("la lista de precios depende del mercado y el canal: un distribuidor del exterior no recibe la nacional en pesos", async ({ page }) => {
    // Lista del mercado Internacional para el Canal Distribución: la moneda la fija el mercado.
    const lista = unico("Distribución Internacional");
    await page.goto("/productos/listas");
    await expect(page.getByText("Sin uso: en el mercado Internacional cada canal necesita su propia lista.").first()).toBeVisible();
    await page.locator("#pb-name").fill(lista);
    await page.locator("#pb-kind").selectOption({ label: "Canal Distribución" });
    await page.locator("#pb-market").selectOption("Internacional");
    await page.getByRole("button", { name: "Crear lista" }).click();
    await expect(page.locator(`input[value="${lista}"]`)).toBeVisible();

    const cotizar = async (cuenta: string, canal: string) => {
      await page.goto("/cuentas/nueva");
      await page.getByLabel(/Nombre de la cuenta/).fill(cuenta);
      await page.locator("#f-market").selectOption("Internacional");
      await page.locator("#f-industry").selectOption({ label: canal });
      await guardar(page);
      await expect(page.getByRole("heading", { level: 1, name: cuenta })).toBeVisible();
      await page.goto("/cotizaciones/nueva");
      await page.waitForLoadState("networkidle");
      await page.getByLabel(/Nombre de la cotización/).fill(`Cotización ${cuenta}`);
      await buscarYElegir(page, /^Cuenta/, cuenta);
      // La cuenta no tiene ciudad: se escribe la de entrega; en Constructores, además, el segmento de obra.
      await page.locator("#f-delivery_city").fill("Quito");
      if (canal === "Canal Constructores") await page.locator("#f-project_segment").selectOption("Hotelería");
      // Exportación: la cuenta no tiene nada acordado, así que la cotización pide Incoterm y tipo de transporte.
      await guardar(page);
      await expect(page.getByText("Revisa los campos marcados.").first()).toBeVisible();
      await page.locator("#f-incoterm").selectOption("FOB");
      await page.locator("#f-transport_type").selectOption("Marítimo");
      await guardar(page);
    };
    // Distribuidor del exterior: su lista de mercado y canal, en dólares.
    await cotizar(unico("Distribuidora Andina"), "Canal Distribución");
    await expect(page).toHaveURL(/\/cotizaciones\/[0-9a-f-]{36}/);
    await page.getByRole("tab", { name: "Detalles" }).click();
    await expect(page.getByText(lista).first()).toBeVisible();
    await expect(page.getByText("USD", { exact: true }).first()).toBeVisible();
    // Su impreso trae las cuentas bancarias del mercado Internacional, no las nacionales.
    const exterior = page.url().split("?")[0];
    // Informes: con cotizaciones en pesos y en dólares, los totales van separados por moneda y no se suman; el CSV
    // lleva la moneda de cada fila.
    const informe = new URLSearchParams({ objeto: "quotes", def: JSON.stringify({ groupBy: "status", aggregate: { fn: "sum", field: "net_total" } }) });
    await page.goto(`/informes/nuevo?${informe}`);
    await expect(page.getByTestId("informe-monedas")).toContainText("COP y USD");
    await expect(page.getByTestId("informe-moneda")).toHaveCount(2);
    await expect(page.locator('[data-testid="informe-moneda"][data-moneda="USD"]')).toContainText("USD");
    const csv = await (await page.request.get(`/api/informes/export?${informe}`)).text();
    expect(csv.split("\n")[0]).toContain(";Moneda;");
    expect(csv).toMatch(/;USD;/);
    expect(csv).toMatch(/;COP;/);
    await page.goto(exterior);
    // La oportunidad ya tiene una cotización: al editarla se avisa qué pasa con la cuenta. Quien maneja clientes puede
    // cambiarla mientras haya solo borradores, pero no a una cuenta de otro mercado o canal (la base lo rechaza).
    const oportunidad = await page.locator('main a[href^="/oportunidades/"]').first().getAttribute("href");
    await page.goto(`${oportunidad}/editar`);
    await expect(page.getByTestId("cuenta-fija")).toContainText("cotizaciones en borrador");
    await page.getByRole("button", { name: "Quitar selección" }).first().click();
    await buscarYElegir(page, /^Cuenta/, "Casa Viva");
    await guardar(page);
    await expect(page.getByText(/es de otro mercado o canal/).first()).toBeVisible();
    await page.goto(exterior);
    await page.goto("/configuracion/documentos");
    await page.locator('textarea[name="payment_lines"]').fill("BANCO NACIONAL DE PRUEBA Cta Cte 000");
    await page.locator('textarea[name="payment_lines_intl"]').fill("INTERNATIONAL TEST BANK · SWIFT TESTUS00 · Account 000");
    await page.locator('input[name="payment_note_intl"]').fill("Send the payment receipt to your sales advisor.");
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(page.getByText("Guardado. Las cotizaciones y los pedidos ya se imprimen con estos datos.")).toBeVisible();
    await page.goto(exterior.replace("/cotizaciones/", "/imprimir/cotizacion/"));
    await expect(page.locator("article")).toContainText("INTERNATIONAL TEST BANK · SWIFT TESTUS00 · Account 000");
    await expect(page.locator("article")).toContainText("Send the payment receipt to your sales advisor.");
    // … y el Incoterm, el tipo de transporte y la nota del término FOB.
    await expect(page.locator("article")).toContainText("Incoterm: FOB");
    await expect(page.locator("article")).toContainText("Tipo de transporte: Marítimo");
    await expect(page.locator("article")).toContainText("Término FOB: La naviera o agente de carga será seleccionado por el cliente");
    await expect(page.locator("article")).not.toContainText("BANCO NACIONAL DE PRUEBA");
    // Y una cotización nacional, solo las nacionales.
    // Buscada por su número: con las cotizaciones que crean otras pruebas ya no queda en la primera página.
    await page.goto("/cotizaciones?q=COT-1001");
    await page.getByRole("link", { name: "COT-1001" }).click();
    await expect(page).toHaveURL(/\/cotizaciones\/[0-9a-f-]{36}/);
    await page.goto(page.url().split("?")[0].replace("/cotizaciones/", "/imprimir/cotizacion/"));
    await expect(page.locator("article")).toContainText("BANCO NACIONAL DE PRUEBA Cta Cte 000");
    await expect(page.locator("article")).not.toContainText("INTERNATIONAL TEST BANK");
    // Constructor del exterior sin lista de su canal: no se crea (ni usa la general en USD ni la nacional).
    await cotizar(unico("Constructora Andina"), "Canal Constructores");
    await expect(page.getByText("No hay una lista de precios activa para el mercado Internacional y el Canal Constructores").first()).toBeVisible();
    await expect(page).toHaveURL(/\/cotizaciones\/nueva/);
  });

  test("la oportunidad va al pipeline del mercado y el canal de su cuenta; sin ese pipeline, se avisa y no se crea", async ({ page }) => {
    const nuevaCuenta = async (nombre: string, mercado: string, canal: string) => {
      await page.goto("/cuentas/nueva");
      await page.getByLabel(/Nombre de la cuenta/).fill(nombre);
      await page.locator("#f-market").selectOption(mercado);
      await page.locator("#f-industry").selectOption({ label: canal });
      await guardar(page);
      await expect(page.getByRole("heading", { level: 1, name: nombre })).toBeVisible();
    };
    // Distribuidor del exterior: el pipeline internacional de Distribución, no el nacional.
    const exterior = unico("Distribuidora Pacífico");
    await nuevaCuenta(exterior, "Internacional", "Canal Distribución");
    await page.goto("/oportunidades/nueva");
    await page.waitForLoadState("networkidle");
    await buscarYElegir(page, /^Cuenta/, exterior);
    await expect(page.getByText("Pipeline del Canal Distribución · Internacional: Distribución internacional.")).toBeVisible();
    // B2C nacional sin pipeline: se avisa y la base no deja crear la oportunidad.
    const hogar = unico("Hogar Feliz");
    await nuevaCuenta(hogar, "Nacional", "Canal B2C");
    await page.goto("/oportunidades/nueva");
    await page.waitForLoadState("networkidle");
    // La oportunidad anterior no se guardó y quedó como borrador con su cuenta: se descarta.
    await page.getByRole("button", { name: "Descartar borrador" }).click();
    await page.getByLabel(/Nombre de la oportunidad/).fill(unico("Remodelación Baño"));
    await buscarYElegir(page, /^Cuenta/, hogar);
    await expect(page.getByText("No hay pipeline para el mercado Nacional y el Canal B2C").first()).toBeVisible();
    await page.getByLabel(/Etapa/).selectOption({ index: 1 });
    await page.getByLabel(/Valor/).fill("1000000");
    await guardar(page);
    await expect(page.getByText("No hay un pipeline activo para el mercado Nacional y el Canal B2C").first()).toBeVisible();
    // Duplicar a un mercado que ya tiene el pipeline de ese canal se rechaza con un mensaje claro.
    await page.goto("/configuracion/pipelines");
    const seccion = page.locator("section").filter({ has: page.locator('input[value="Distribución y retail"]') });
    await seccion.getByRole("button", { name: "Duplicar" }).click();
    await expect(seccion.getByText("Ese canal ya tiene un pipeline activo en el mercado Internacional.")).toBeVisible();
  });

  test("las cotizaciones son partes: el valor suma las abiertas y una parte aceptada se separa como ganada", async ({ page }) => {
    // Cuenta del Canal Constructores y su oportunidad.
    const cuenta = unico("Promotora Andes");
    await page.goto("/cuentas/nueva");
    await page.getByLabel(/Nombre de la cuenta/).fill(cuenta);
    await page.locator("#f-industry").selectOption({ label: "Canal Constructores" });
    await guardar(page);
    await expect(page.getByRole("heading", { level: 1, name: cuenta })).toBeVisible();
    const proyecto = unico("Proyecto Andes");
    await page.goto("/oportunidades/nueva");
    await page.waitForLoadState("networkidle");
    await page.getByLabel(/Nombre de la oportunidad/).fill(proyecto);
    await buscarYElegir(page, /^Cuenta/, cuenta);
    await page.getByLabel(/Valor/).fill("100");
    await guardar(page);
    await expect(page.getByRole("heading", { level: 1, name: proyecto })).toBeVisible();
    const oportunidad = page.url().split("?")[0];

    // Dos partes: Torre 1 (1 mueble) y Torre 2 (2 muebles) con el precio de la lista del canal.
    const parte = async (nombre: string, cantidad: string) => {
      await page.goto(oportunidad);
      await page.getByRole("link", { name: "Nueva cotización" }).first().click();
      await page.waitForLoadState("networkidle");
      await page.getByLabel(/Nombre de la cotización/).fill(nombre);
      await page.locator("#f-delivery_city").fill("Medellín");
      await page.locator("#f-project_segment").selectOption("Obras Estrato Medio");
      await guardar(page);
      await expect(page).toHaveURL(/\/cotizaciones\/[0-9a-f-]{36}/);
      await expect(async () => {
        await page.locator("#ql-product").fill("DEMO-MB-060");
        await page.getByRole("option", { name: /DEMO-MB-060/ }).first().click({ timeout: 2000 });
      }).toPass();
      await page.locator("#ql-qty").fill(cantidad);
      await page.getByRole("button", { name: "Agregar" }).click();
      await expect(page.getByText("DEMO-MB-060").first()).toBeVisible();
      return page.url().split("?")[0];
    };
    const torre1 = await parte("Torre 1", "1");
    await parte("Torre 2", "2");
    const valor = () => page.locator("main").getByText(/^\$[\d,]+$/).first();
    // Sin decir qué es la segunda, solo cuenta la de menor valor.
    await page.goto(oportunidad);
    await expect(valor()).toHaveText("$1,250,000");
    // Las torres son partes del mismo negocio: «Se suma», y el valor es la suma de las dos.
    await page.goBack();
    await page.getByTestId("cotizacion-papel-adds").click();
    await expect(page.getByTestId("cotizacion-papel")).toHaveCount(0);
    await page.goto(oportunidad);
    await expect(valor()).toHaveText("$3,750,000");

    // El cliente acepta la Torre 1: se separa en su propia oportunidad ganada y la original queda con la Torre 2.
    await page.goto(torre1);
    await page.getByRole("list", { name: "Estado" }).getByRole("button", { name: "Aceptada" }).click();
    // Estado con consecuencias: se confirma diciendo qué pasa.
    await expect(page.getByRole("dialog")).toContainText("esta parte se separa en su propia oportunidad ganada");
    await page.getByRole("dialog").getByRole("button", { name: "Sí, aceptada" }).click();
    await expect(page.getByRole("link", { name: new RegExp(`${proyecto} · Torre 1`, "i") }).first()).toBeVisible();
    await page.goto(`${oportunidad}?tab=cotizaciones`);
    await expect(page.getByRole("heading", { name: /Partes ganadas/ })).toBeVisible();
    await expect(page.getByRole("link", { name: new RegExp(`${proyecto} · Torre 1`, "i") })).toBeVisible();
    await expect(valor()).toHaveText("$2,500,000");
  });

  test("la cuenta de la cotización debe ser la de la oportunidad", async ({ page }) => {
    await page.goto("/cotizaciones/nueva");
    await page.waitForLoadState("networkidle");
    await page.getByLabel(/Nombre de la cotización/).fill(unico("Cuenta cruzada"));
    await buscarYElegir(page, /^Oportunidad/, "Exhibición nueva tienda");
    // Al elegir la oportunidad, «Cuenta» toma la suya.
    await expect(page.locator("main").getByText("Distribuidora Hogar y Acabados Ltda.").first()).toBeVisible();
    // La cuenta es el primer campo de relación del formulario.
    await page.getByRole("button", { name: "Quitar selección" }).first().click();
    await buscarYElegir(page, /^Cuenta/, "Casa Viva");
    await guardar(page);
    await expect(page.getByText(/debe ser la misma de la oportunidad \(Distribuidora Hogar y Acabados Ltda\.\)/).first()).toBeVisible();
    await expect(page).toHaveURL(/\/cotizaciones\/nueva/);
  });

  test("Indicadores muestra un embudo por mercado y canal", async ({ page }) => {
    await page.goto("/indicadores");
    await expect(page.getByRole("heading", { name: "Embudos de ventas por mercado y canal" })).toBeVisible();
    const constructores = page.getByRole("region", { name: "Embudo Canal Constructores · Nacional" });
    const distribucion = page.getByRole("region", { name: "Embudo Canal Distribución · Nacional" });
    await expect(page.getByRole("region", { name: "Embudo Canal Distribución · Internacional" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Embudo Canal Constructores · Internacional" })).toBeVisible();
    await expect(constructores.getByText("Especificación técnica", { exact: true })).toBeVisible();
    await expect(constructores.getByText("Muestras y catálogo", { exact: true })).toHaveCount(0);
    await expect(distribucion.getByText("Muestras y catálogo", { exact: true })).toBeVisible();
    await expect(distribucion.getByText("Especificación técnica", { exact: true })).toHaveCount(0);
  });

  test("registra una tarea y la completa", async ({ page }) => {
    const asunto = unico("Llamar al arquitecto");
    await page.goto("/actividades/nueva");
    await page.getByLabel(/Asunto/).fill(asunto);
    await guardar(page);
    await expect(page.getByRole("heading", { level: 1, name: asunto })).toBeVisible();
    await page.goto("/actividades");
    const fila = page.getByRole("listitem").filter({ hasText: asunto });
    await fila.getByRole("checkbox", { name: "Marcar como completada" }).check();
    await expect(fila.getByRole("checkbox", { name: "Marcar como pendiente" })).toBeChecked();
    await page.waitForLoadState("networkidle");
    await page.reload();
  });

  test("consulta en SAP la cartera de una cuenta y el inventario de un producto", async ({ page }) => {
    await page.goto("/cuentas?q=Casa%20Viva");
    await page.getByRole("link", { name: "Almacenes Casa Viva" }).first().click();
    await page.getByRole("tab", { name: "SAP" }).click();
    await expect(page.getByText(/cupo/i).first()).toBeVisible();
  });

  test("al activar un pedido crea su oferta de venta en SAP", async ({ page }) => {
    await page.goto("/configuracion/sap");
    const oferta = page.getByRole("checkbox", { name: /crear su oferta de venta/ });
    await oferta.check();
    await page.getByRole("button", { name: "Guardar", exact: true }).first().click();
    await page.waitForLoadState("networkidle");

    const nombre = unico("Pedido de prueba");
    await page.goto("/pedidos/nuevo");
    await page.getByLabel(/Nombre del pedido/).fill(nombre);
    await buscarYElegir(page, /^Cuenta/, "Casa Viva");
    await page.locator("#f-order_source").selectOption("Orden de compra");
    await guardar(page);
    await expect(page.getByRole("heading", { level: 1, name: new RegExp(nombre) })).toBeVisible();

    await buscarYElegir(page, /producto/i, "DEMO-MB-060");
    await page.getByRole("button", { name: "Agregar" }).click();
    await expect(page.getByText("DEMO-MB-060").first()).toBeVisible();

    await page.getByRole("list", { name: "Estado" }).getByRole("button", { name: "Activado" }).click();
    // Antes de crear la oferta en SAP se pide confirmación; «Volver» no cambia nada.
    await page.getByRole("dialog").getByRole("button", { name: "Volver" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await page.getByRole("list", { name: "Estado" }).getByRole("button", { name: "Activado" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Activar pedido" }).click();
    await page.getByRole("tab", { name: "SAP" }).click();
    await expect(page.getByText(/oferta/i).first()).toBeVisible();
    await expect(page.getByText(/^6\d{3}$|N\.º.*6\d{3}/).first()).toBeVisible();
  });
});

test.describe("aprobaciones", () => {
  test("una cotización con descuento alto no se puede presentar sin pasar por aprobación", async ({ browser }) => {
    const asesora = await (await browser.newContext({ storageState: sesion("asesora") })).newPage();
    await asesora.goto("/oportunidades");
    await asesora.getByRole("link", { name: "Hogar y Acabados · Exhibición nueva tienda Chía" }).first().click();
    await asesora.getByRole("link", { name: "Nueva cotización" }).click();
    await expect(asesora).toHaveURL(/\/cotizaciones\/nueva/);
    await asesora.waitForLoadState("networkidle");
    await guardar(asesora);
    await expect(asesora).toHaveURL(/\/cotizaciones\/[0-9a-f-]{36}/);

    await expect(async () => {
      await asesora.locator("#ql-product").fill("mueble");
      await asesora.getByRole("option").first().click({ timeout: 2000 });
    }).toPass();
    await asesora.locator("#ql-disc").fill("20");
    await asesora.getByRole("button", { name: "Agregar" }).click();
    await expect(asesora.getByText("Requiere aprobación:")).toBeVisible();

    // Saltar a «Presentada» desde la barra de estados se rechaza y la cotización sigue en Borrador.
    await asesora.getByRole("list", { name: "Estado" }).getByRole("button", { name: "Presentada", exact: true }).click();
    await expect(asesora.getByText(/requiere aprobación .*antes de pasarla a «Presentada»/)).toBeVisible();
    await asesora.reload();
    await expect(asesora.getByRole("list", { name: "Estado" }).getByRole("button", { name: "Borrador", exact: true })).toBeDisabled();
    await expect(asesora.getByRole("button", { name: /enviar a aprobaci/i })).toBeVisible();
  });

  test("un descuento alto va a aprobación, el jefe recibe el push y lo aprueba", async ({ browser }) => {
    const contextoGerente = await browser.newContext({ storageState: sesion("gerente") });
    const dispositivo = await usarPushSimulado(contextoGerente);
    const gerente = await contextoGerente.newPage();
    await activarPush(gerente);

    const asesora = await (await browser.newContext({ storageState: sesion("asesora") })).newPage();
    await asesora.goto("/cotizaciones");
    await asesora.getByRole("link", { name: "COT-1001" }).click();
    const linea = asesora.getByRole("list").filter({ has: asesora.getByRole("textbox", { name: "Descuento %" }) }).getByRole("listitem").first();
    await linea.getByRole("textbox", { name: "Descuento %" }).fill("25");
    await linea.getByRole("button", { name: "Guardar" }).click();
    await asesora.waitForLoadState("networkidle");
    await asesora.reload();
    await asesora.getByRole("button", { name: /enviar a aprobaci/i }).click();
    await expect(asesora.getByText(/pendiente|en revisión|espera/i).first()).toBeVisible();

    // La notificación de la campana también llega como push, cifrada y con el enlace al registro.
    await expect.poll(() => pushRecibidos(dispositivo), { timeout: 30_000 }).toEqual([expect.objectContaining({ link: expect.stringMatching(/^\/cotizaciones\//) })]);

    await gerente.goto("/aprobaciones");
    await expect(gerente.getByText(/COT-1001|Remodelación 180/).first()).toBeVisible();
    await gerente.getByRole("button", { name: "Aprobar" }).first().click();
    await gerente.waitForLoadState("networkidle");
    await gerente.reload();
    await expect(gerente.getByText("No tienes solicitudes por aprobar.")).toBeVisible();

    await asesora.context().close();
    await gerente.context().close();
  });
});
