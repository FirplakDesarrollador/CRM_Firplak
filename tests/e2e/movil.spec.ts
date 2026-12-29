import { expect, test } from "@playwright/test";
import { sesion, unico } from "./ayuda";

const PAGINAS = ["/inicio", "/cuentas", "/contactos", "/prospectos", "/oportunidades", "/oportunidades/pipeline", "/cotizaciones", "/pedidos",
  "/productos", "/casos", "/campanas", "/actividades", "/aprobaciones", "/indicadores", "/metas", "/pronostico", "/informes",
  "/preferencias", "/configuracion", "/configuracion/sap", "/configuracion/microsoft-365", "/configuracion/asistentes"];

test.use({ storageState: sesion("admin") });

test("ninguna página se desborda a lo ancho en el celular", async ({ page }) => {
  for (const ruta of PAGINAS) {
    await page.goto(ruta);
    await page.waitForLoadState("networkidle");
    const ancho = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    expect(ancho[0], `${ruta} mide ${ancho[0]} px en una pantalla de ${ancho[1]} px`).toBeLessThanOrEqual(ancho[1]);
  }
});

test("las fichas no se desbordan en el celular, llevan a registrar actividad y las líneas de cotización tienen etiquetas", async ({ page }) => {
  const ancho = () => page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  const abrir = async (lista: string, enlace: string) => {
    await page.goto(lista);
    await page.locator(`main [data-fila] a[href^="${enlace}/"]`).first().click();
    await page.waitForLoadState("networkidle");
  };
  for (const [lista, enlace] of [["/cuentas", "/cuentas"], ["/oportunidades", "/oportunidades"], ["/contactos", "/contactos"]]) {
    await abrir(lista, enlace);
    const [scroll, client] = await ancho();
    expect(scroll, `${page.url()} mide ${scroll} px en una pantalla de ${client} px`).toBeLessThanOrEqual(client);
  }
  // «Registrar actividad» arriba lleva al panel, con los cinco tipos a la vista.
  await page.getByRole("link", { name: "Registrar actividad" }).click();
  await expect(page).toHaveURL(/#actividad$/);
  for (const tipo of ["Tarea", "Llamada", "Reunión", "Correo", "Nota"]) await expect(page.getByRole("tab", { name: tipo })).toBeInViewport();
  // En la cotización, cantidad, precio y descuento llevan su etiqueta visible.
  await page.goto("/cotizaciones?q=COT-1002");
  await page.getByRole("link", { name: "COT-1002" }).click();
  const linea = page.locator("li.linea").first();
  await linea.locator("button.linea-fila").tap();
  for (const etiqueta of ["Cantidad", "Precio unit.", "Desc. %", "Unit. neto", "Total"]) await expect(linea.getByText(etiqueta, { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  const [scroll, client] = await ancho();
  expect(scroll).toBeLessThanOrEqual(client);
});

test("la barra inferior se esconde al bajar por la página y vuelve al subir", async ({ page }) => {
  await page.goto("/inicio");
  const barra = page.getByRole("navigation", { name: "Navegación principal" });
  await expect(barra).toBeInViewport();
  // En el celular no hay rueda: se mueve la página, como hace el dedo.
  const mover = (y: number) => page.evaluate((y) => window.scrollTo(0, y), y);
  // La barra empieza a escuchar el desplazamiento cuando la página termina de cargar.
  await page.waitForLoadState("networkidle");
  await expect(async () => {
    await mover(300);
    await mover(600);
    await expect(barra).toHaveAttribute("data-oculta", "true", { timeout: 1000 });
  }).toPass();
  await expect(barra).not.toBeInViewport();
  await mover(400);
  await expect(barra).not.toHaveAttribute("data-oculta", "true");
  await expect(barra).toBeInViewport();
  // Con «Más» abierto la barra se queda, aunque la página se mueva.
  await barra.getByRole("button", { name: "Más" }).click();
  await mover(900);
  await expect(barra).toBeInViewport();
});

test("la barra inferior reemplaza al menú y «Más» abre los demás módulos", async ({ page }) => {
  await page.goto("/inicio");
  const barra = page.getByRole("navigation", { name: "Navegación principal" });
  await expect(barra).toBeInViewport();
  await barra.getByRole("link", { name: "Cuentas" }).click();
  await expect(page).toHaveURL(/\/cuentas/);
  await expect(barra.getByRole("link", { name: "Cuentas" })).toHaveAttribute("aria-current", "page");

  await barra.getByRole("button", { name: "Más" }).click();
  const hoja = page.getByRole("navigation", { name: "Más módulos" });
  await expect(hoja).toBeVisible();
  await hoja.getByRole("link", { name: "Productos" }).click();
  await expect(page).toHaveURL(/\/productos/);
  await expect(hoja).toHaveCount(0);
});

// Reporte de Luis (10 nov 2026): con el día preparado y el celular en modo avión, tocar «Actividades» mostraba
// un error en vez de lo descargado. Se prueba con el toque real: un `goto` no pasa por el mismo camino.
test("sin señal, tocar una sección de la barra inferior abre lo descargado", async ({ page, context }) => {
  await page.goto("/inicio");
  const tarjeta = page.getByRole("region", { name: "Consulta sin señal" });
  await tarjeta.getByRole("button", { name: "Preparar la semana" }).click();
  await expect(tarjeta.getByText(/^Descargado hoy, /)).toBeVisible();
  // La pantalla queda guardada con sus archivos, y el service worker ya atiende esta página.
  // (el HTML de la pantalla es lo último que se guarda, después de sus archivos).
  await expect.poll(() => page.evaluate(async () => {
    if (!(await caches.has("firplak-crm-sin-conexion"))) return 0;
    const cache = await caches.open("firplak-crm-sin-conexion");
    return (await cache.match("/sin-conexion")) ? (await cache.keys()).length : 0;
  })).toBeGreaterThan(1);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);

  await context.setOffline(true);
  await expect(page.getByRole("status").filter({ hasText: "Sin conexión: no se puede guardar." })).toBeVisible();
  await page.getByRole("navigation", { name: "Navegación principal" }).getByRole("link", { name: "Actividades" }).click();
  await expect(page).toHaveURL(/\/sin-conexion#volver=%2Factividades$/);
  // Hasta aquí llega el modo de desarrollo (sin servidor la página no termina de cargar): que los datos se vean
  // se comprueba con la app compilada, `npm run dev:demo -- --vercel`.
  await expect(page.getByRole("heading", { level: 1, name: "Consulta sin señal" })).toBeVisible();
  await context.setOffline(false);
});

test("el buscador muestra un texto que cabe en el celular", async ({ page }) => {
  await page.goto("/inicio");
  const buscador = page.getByRole("textbox", { name: "Búsqueda global" });
  await expect(buscador).toHaveAttribute("placeholder", "Buscar");
  const cabe = await buscador.evaluate((input: HTMLInputElement) => {
    const estilo = getComputedStyle(input);
    const lienzo = document.createElement("canvas").getContext("2d")!;
    lienzo.font = estilo.font;
    return lienzo.measureText(input.placeholder).width <= input.clientWidth - parseFloat(estilo.paddingLeft) - parseFloat(estilo.paddingRight);
  });
  expect(cabe).toBe(true);
});

test("el gráfico de tendencia se lee en el celular: texto real de 11 px, fechas sin encimarse y detalle al tocar", async ({ page }) => {
  await page.goto("/pronostico");
  const grafico = page.getByRole("group", { name: "Tendencia del pronóstico" });
  await expect(grafico).toBeVisible();
  await expect.poll(() => grafico.evaluate((svg: SVGSVGElement) => svg.viewBox.baseVal.width === Math.round(svg.getBoundingClientRect().width))).toBe(true);
  const medidas = await grafico.evaluate((svg: SVGSVGElement) => {
    const alto = svg.getBoundingClientRect().height;
    const fechas = [...svg.querySelectorAll("text")].filter((t) => Number(t.getAttribute("y")) > alto - 20).map((t) => t.getBoundingClientRect());
    return { alto, cruces: fechas.slice(1).filter((f, i) => f.left < fechas[i].right).length, fuente: svg.querySelector("text")!.getAttribute("font-size") };
  });
  expect(medidas.fuente).toBe("11");
  expect(medidas.alto).toBe(200);
  expect(medidas.cruces).toBe(0);
  await grafico.scrollIntoViewIfNeeded();
  const caja = (await grafico.boundingBox())!;
  await page.mouse.click(caja.x + caja.width / 2, caja.y + caja.height / 2);
  await expect(page.getByRole("status").filter({ hasText: "Potencial" })).toBeVisible();
  // La página tiene dos gráficas con tabla: la de tendencia es la segunda.
  await page.getByText("Ver datos en tabla").last().click();
  await expect(page.getByRole("columnheader", { name: "Fecha", exact: true })).toBeVisible();
});

test("Pronóstico por asesor muestra las cifras en tarjetas, sin desplazarse a los lados", async ({ page }) => {
  await page.goto("/pronostico");
  const seccion = page.locator("section", { has: page.getByRole("heading", { name: "Pronóstico por asesor" }) });
  await expect(seccion.locator("table")).toBeHidden();
  const tarjeta = seccion.getByRole("listitem").filter({ hasText: "abiertas" }).first();
  for (const cifra of ["Cerrado", "Compromiso", "Mejor caso", "Pipeline", "Meta", "Pronóstico final"]) {
    const dentro = await tarjeta.getByText(cifra, { exact: true }).evaluate((e) => e.getBoundingClientRect().right <= document.documentElement.clientWidth);
    expect(dentro, cifra).toBe(true);
  }
});

test("el embudo usa todo el ancho y sus detalles aparecen al enfocar", async ({ page }) => {
  await page.goto("/indicadores");
  await expect(page.locator("main ol > li").first()).toBeVisible();
  // Las barras entran animadas al llegar al embudo: se mide cuando ya terminaron de abrirse.
  await page.locator("main ol > li").first().scrollIntoViewIfNeeded();
  const barras = () => page.locator("main ol > li").evaluateAll((filas) => filas.map((f) => f.children[1].firstElementChild!.getBoundingClientRect().width));
  await expect.poll(async () => Math.max(...(await barras()))).toBeGreaterThan(200);
  const etapa = page.locator("main ol > li").first();
  // Cada etapa lleva a la lista de oportunidades filtrada por ella.
  await expect(etapa.getByRole("link")).toHaveAttribute("href", /^\/oportunidades\?scope=all&f=.*stage_id/);
  await etapa.getByRole("link").focus();
  const detalle = etapa.getByRole("tooltip");
  await expect(detalle).toBeVisible();
  const caja = (await detalle.boundingBox())!;
  expect(caja.x + caja.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await etapa.getByRole("link").click();
  await expect(page).toHaveURL(/\/oportunidades\?scope=all&f=/);
  await expect(page.getByTestId("lista-filas")).toBeVisible();
});

test("en el celular el logo de fondo queda quieto y no hay luz de fondo", async ({ page }) => {
  await page.goto("/inicio");
  await expect(page.locator(".brand-backdrop-logo")).toHaveCount(1);
  await expect.poll(() => page.locator(".brand-backdrop-logo").evaluate((e) => getComputedStyle(e).animationName)).toBe("none");
  // La luz de fondo es solo de pantallas anchas: en el teléfono el suelo queda blanco o negro, como antes.
  await expect(page.locator(".fondo-animado")).toBeHidden();
  await expect(page.locator(".fondo-animado")).toHaveAttribute("data-movimiento", "no");
});

test("la app es instalable: manifiesto, íconos y página sin conexión", async ({ page, request }) => {
  const manifiesto = await (await request.get("/manifest.webmanifest")).json();
  expect(manifiesto.display).toBe("standalone");
  expect(manifiesto.start_url).toBe("/inicio");
  for (const icono of manifiesto.icons) expect((await request.get(icono.src)).ok()).toBe(true);
  await page.goto("/inicio");
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(1);
  await page.goto("/offline");
  await expect(page.getByRole("heading", { name: "Sin conexión" })).toBeVisible();
});

test("instalada en el iPhone, la cabecera baja bajo la hora y la isla dinámica; en el navegador queda igual", async ({ page }) => {
  await page.goto("/inicio");
  const cabecera = page.locator("header.shell-bar");
  const medir = () => cabecera.evaluate((h) => ({ relleno: getComputedStyle(h).paddingTop, arriba: h.firstElementChild!.getBoundingClientRect().top }));
  // En el navegador no hay franja superior: la cabecera sigue pegada arriba, sin relleno.
  expect(await medir()).toEqual({ relleno: "0px", arriba: 0 });

  // Como app instalada, iOS reporta un área segura de 59 px (hora, señal, batería e isla dinámica); la cabecera
  // baja eso más 12 px de aire.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride" as never, { insets: { top: 59, topMax: 59 } } as never);
  await expect.poll(medir).toEqual({ relleno: "71px", arriba: 71 });
  await expect(page.getByRole("link", { name: "Inicio" }).first()).toBeInViewport();
});

test("instalada en el celular, los campos usan 16 px para que iOS no amplíe al enfocarlos; el zoom manual sigue", async ({ page }) => {
  await page.goto("/cuentas/nueva");
  const campo = page.getByLabel(/Nombre de la cuenta/);
  const letra = () => campo.evaluate((el) => getComputedStyle(el).fontSize);
  // En el navegador el campo conserva su tamaño de siempre.
  expect(await letra()).toBe("14px");
  const viewport = await page.locator('meta[name="viewport"]').getAttribute("content");
  expect(viewport).not.toMatch(/maximum-scale|user-scalable/);

  // Chrome no emula display-mode: standalone; se activa la misma regla de la hoja de estilos con la condición que sí
  // cumple este celular emulado (pointer: coarse). Comprueba que le gana al tamaño de .input y .select.
  const activada = await page.evaluate(() => {
    const regla = [...document.styleSheets].flatMap((h) => { try { return [...h.cssRules]; } catch { return []; } })
      .find((r): r is CSSMediaRule => r instanceof CSSMediaRule && r.conditionText.includes("display-mode: standalone"));
    if (!regla) return false;
    regla.media.mediaText = "(pointer: coarse)";
    return true;
  });
  expect(activada).toBe(true);
  await expect.poll(letra).toBe("16px");
  await expect.poll(() => page.locator("#f-market").evaluate((el) => getComputedStyle(el).fontSize)).toBe("16px");
});

test("en el celular el formulario oculta la barra de pestañas, deja Guardar abajo y al guardar las pestañas vuelven", async ({ page }) => {
  const pestanas = page.locator("nav.dock");
  await page.goto("/cuentas");
  await expect(pestanas).toBeVisible();
  await page.goto("/cuentas/nueva");
  await expect(pestanas).toBeHidden();
  await page.getByLabel(/Nombre de la cuenta/).fill(unico("Cuenta celular"));
  await page.locator("#f-industry").selectOption({ label: "Canal Constructores" });
  const boton = page.getByRole("button", { name: "Guardar cuenta" });
  await expect(boton).toBeInViewport();
  // La barra de guardar queda pegada al borde inferior, en el sitio que ocupaban las pestañas.
  const hueco = await page.locator(".form-barra").evaluate((b) => window.innerHeight - b.getBoundingClientRect().bottom);
  expect(hueco).toBeGreaterThanOrEqual(0);
  expect(hueco).toBeLessThan(24);
  await boton.tap();
  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);
  await expect(pestanas).toBeVisible();
  // Al editar también se ocultan.
  await page.goto(`${page.url()}/editar`);
  await expect(page.getByRole("button", { name: "Guardar cuenta" })).toBeVisible();
  await expect(pestanas).toBeHidden();
});

test("en el celular la etapa de la oportunidad se elige en una lista desplegable", async ({ page }) => {
  const nombre = unico("Oportunidad móvil");
  await page.goto("/oportunidades/nueva");
  await page.waitForLoadState("networkidle");
  await page.getByLabel(/Nombre de la oportunidad/).fill(nombre);
  await page.getByLabel(/^Cuenta/).fill("Casa Viva");
  await page.getByRole("option", { name: /Casa Viva/i }).first().click();
  await page.getByLabel(/Etapa/).selectOption({ index: 1 });
  await page.getByLabel(/Valor/).fill("5000000");
  await page.locator("main").getByRole("button", { name: /^Guardar/ }).click();
  await expect(page).toHaveURL(/\/oportunidades\/[0-9a-f-]{36}/);

  // La ruta horizontal no se muestra: una fila con la etapa actual abre todas las etapas abiertas, con su probabilidad, en una hoja.
  await expect(page.getByRole("list", { name: "Etapas" })).toBeHidden();
  const fila = page.getByTestId("fase-movil").getByRole("button", { name: /^Etapa/ });
  await expect(fila).toBeVisible();
  // «Marcar ganada» y «Marcar perdida» caben completas debajo.
  for (const boton of ["Marcar ganada", "Marcar perdida"]) await expect(page.getByRole("button", { name: boton })).toBeInViewport();
  await fila.click();
  const hoja = page.getByRole("dialog", { name: "Etapa" });
  await expect(hoja).toBeVisible();
  const opciones = hoja.getByRole("button");
  expect(await opciones.count()).toBeGreaterThan(2);
  for (const texto of await opciones.allTextContents()) expect(texto).toMatch(/\d+%/);
  await expect(hoja.locator("[aria-current]")).toHaveCount(1);
  expect((await opciones.first().boundingBox())!.height).toBeGreaterThanOrEqual(44);

  // Elegir otra etapa la mueve, cierra la hoja y sigue ahí al recargar.
  const destino = (await opciones.nth(2).locator(".fase-nombre").textContent())!;
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/oportunidades/")),
    opciones.nth(2).click(),
  ]);
  await expect(hoja).toBeHidden();
  await expect(page.locator(".error-text")).toHaveCount(0);
  await expect(fila.locator(".fase-valor")).toHaveText(destino);
  await page.reload();
  await expect(fila.locator(".fase-valor")).toHaveText(destino);
  const ancho = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(ancho[0]).toBeLessThanOrEqual(ancho[1]);
});

test("la barra inferior es una píldora con una sola pestaña activa; con «Más» abierto solo «Más» queda activo", async ({ page }) => {
  await page.goto("/cuentas");
  const barra = page.locator("nav.dock");
  await expect(barra).toBeVisible();
  // Forma de píldora y pestañas con área táctil de al menos 44 px.
  expect(parseFloat(await barra.evaluate((el) => getComputedStyle(el).borderTopLeftRadius))).toBeGreaterThan(100);
  for (const alto of await barra.locator("li > a, li > button").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(alto).toBeGreaterThanOrEqual(44);
  const activas = barra.locator(".dock-active");
  await expect(activas).toHaveCount(1);
  await expect(activas).toContainText("Cuentas");
  // «Más» abierto: la selección pasa a «Más» y Cuentas deja de verse activa; al cerrar, vuelve.
  await barra.getByRole("button").last().click();
  await expect(activas).toHaveCount(1);
  await expect(activas).toContainText("Más");
  await barra.getByRole("button").last().click();
  await expect(activas).toContainText("Cuentas");
});

test("en el celular los botones, campos y la barra superior miden 44 px, y las acciones pequeñas amplían su área de toque", async ({ page }) => {
  // Espera a que el elemento esté a la vista: al abrir una página, primero pasa la pantalla de arranque.
  const alto = async (sel: string) => {
    const el = page.locator(sel).filter({ visible: true }).first();
    await el.waitFor();
    return el.evaluate((e) => e.getBoundingClientRect().height);
  };
  // Formulario: campos, selectores y botones.
  await page.goto("/cuentas/nueva");
  for (const sel of ["main .input", "main select.select", "main .btn:not(.btn-sm)"]) expect(await alto(sel)).toBeGreaterThanOrEqual(44);
  // Barra superior de una pantalla interna: volver, buscar y menú de usuario.
  for (const sel of ["header .barra-atras", "header input[aria-label='Búsqueda global']", "header button:has(.avatar)"]) expect(await alto(sel)).toBeGreaterThanOrEqual(44);
  // En una lista, la barra completa: buscar, crear y menú de usuario.
  await page.goto("/cuentas");
  for (const sel of ["header input[aria-label='Búsqueda global']", "header .btn-icon", "header button:has(.avatar)"]) expect(await alto(sel)).toBeGreaterThanOrEqual(44);
  // Un enlace pequeño («Volver a la lista» de Ajustar precios) se ve igual, pero su área de toque llega a 44 px.
  await page.goto("/productos/ajustar-precios");
  const area = (sel: string) => page.locator(sel).first().evaluate((e) => ({ propio: e.getBoundingClientRect().height, toque: parseFloat(getComputedStyle(e, "::after").height) }));
  const volver = await area("main a.toque");
  expect(volver.propio).toBeLessThan(30);
  expect(volver.toque).toBeGreaterThanOrEqual(44);
  // Actividades: la casilla se marca tocando al lado, y Eliminar se ve sin pasar el cursor.
  const asunto = unico("Toque");
  await page.goto("/actividades/nueva?type=task");
  await page.getByLabel("Asunto").fill(asunto);
  await page.getByRole("button", { name: "Guardar" }).first().click();
  await expect(page).not.toHaveURL(/\/actividades\/nueva/);
  await page.goto("/actividades");
  const fila = page.locator("li", { hasText: asunto }).first();
  await expect(fila).toBeVisible();
  const casilla = fila.getByRole("checkbox");
  const caja = (await casilla.boundingBox())!;
  await page.mouse.click(caja.x - 8, caja.y + caja.height + 8);
  await expect(casilla).toBeChecked();
  const borrar = fila.getByRole("button", { name: "Eliminar actividad" });
  expect(await borrar.evaluate((e) => getComputedStyle(e).opacity)).toBe("1");
  expect(parseFloat(await borrar.evaluate((e) => getComputedStyle(e, "::after").height))).toBeGreaterThanOrEqual(44);
});

test("en el celular las listas son filas tocables completas, sin desplazamiento lateral, y se pueden ordenar", async ({ page }) => {
  await page.goto("/oportunidades");
  const filas = page.getByTestId("lista-filas").locator("li[data-fila]");
  await expect(filas.first()).toBeVisible();
  await expect(page.locator("[data-lista] table")).toBeHidden();
  // Cada fila mide al menos 44 px y la lista no se desborda a lo ancho.
  for (const alto of await filas.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(alto).toBeGreaterThanOrEqual(44);
  expect(await page.getByTestId("lista-filas").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  // Ordenar por nombre, descendente.
  await page.getByLabel("Ordenar por").selectOption({ label: "Nombre de la oportunidad" });
  await expect(page).toHaveURL(/sort=name/);
  await page.getByRole("button", { name: "Orden ascendente" }).click();
  await expect(page).toHaveURL(/dir=desc/);
  // Un toque en el lado derecho de la fila (lejos del nombre) abre el registro.
  const fila = filas.first();
  const nombre = (await fila.getByRole("link").innerText()).trim();
  const caja = (await fila.boundingBox())!;
  await page.mouse.click(caja.x + caja.width - 40, caja.y + caja.height - 8);
  await expect(page).toHaveURL(/\/oportunidades\/[0-9a-f-]{36}/);
  await expect(page.getByRole("heading", { name: nombre }).first()).toBeVisible();
});

test("en el celular toda la tarjeta del Pipeline abre la oportunidad y el selector de etapa mide 44 px", async ({ page }) => {
  await page.goto("/oportunidades/pipeline");
  // En el celular el pipeline es una lista de etapas plegadas: ninguna tarjeta a la vista hasta abrir una etapa.
  const tarjetas = page.locator("li.card", { has: page.getByLabel("Mover a etapa") });
  await expect(page.locator(".kanban-column").first()).toBeVisible();
  await expect(tarjetas.filter({ visible: true })).toHaveCount(0);
  const columnas = page.locator(".kanban-column");
  const ancho = page.viewportSize()!.width;
  expect((await columnas.first().boundingBox())!.width).toBeGreaterThan(ancho * 0.85);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const conTarjetas = columnas.filter({ has: tarjetas }).first();
  const abrir = conTarjetas.locator("header button");
  expect((await abrir.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await abrir.click();
  await expect(abrir).toHaveAttribute("aria-expanded", "true");
  const tarjeta = conTarjetas.locator("li.card").first();
  await expect(tarjeta).toBeVisible();
  // El nombre va como título, no como enlace azul subrayado, y una flecha dice que la tarjeta se toca.
  const nombreEstilo = await tarjeta.getByRole("link").evaluate((el) => { const c = getComputedStyle(el); return { linea: c.textDecorationLine, color: c.color, titulo: (() => { const p = document.createElement("i"); p.style.color = "var(--heading)"; document.body.append(p); const v = getComputedStyle(p).color; p.remove(); return v; })() }; });
  expect(nombreEstilo.linea).toBe("none");
  expect(nombreEstilo.color).toBe(nombreEstilo.titulo);
  await expect(tarjeta.locator("svg.lucide-chevron-right")).toBeVisible();
  const selector = tarjeta.getByLabel("Mover a etapa");
  const s = (await selector.boundingBox())!, t = (await tarjeta.boundingBox())!;
  expect(s.height).toBeGreaterThanOrEqual(44);
  expect(s.width).toBeGreaterThan(t.width * 0.8);
  // El selector sigue respondiendo por encima del enlace estirado.
  expect(await selector.evaluate((el) => { const r = el.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === el; })).toBe(true);
  // Un toque en el monto (no en el nombre) abre la oportunidad.
  const nombre = (await tarjeta.getByRole("link").innerText()).trim();
  const monto = (await tarjeta.locator(".num").first().boundingBox())!;
  await page.mouse.click(monto.x + monto.width / 2, monto.y + monto.height / 2);
  await expect(page).toHaveURL(/\/oportunidades\/[0-9a-f-]{36}/);
  await expect(page.getByRole("heading", { name: nombre }).first()).toBeVisible();
});


test("en el celular las pantallas internas cambian la barra superior: volver, título y buscador como ícono", async ({ page }) => {
  const interna = page.getByTestId("barra-interna");
  // En una lista no hay barra interna: logo, buscador grande y «+».
  await page.goto("/cotizaciones?q=COT-1002");
  await expect(interna).toHaveCount(0);
  await expect(page.locator("header .shell-logo")).toBeVisible();
  // En la ficha: flecha de volver, número del registro y su tipo; sin logo ni «+».
  await page.locator("main [data-fila] a", { hasText: "COT-1002" }).click();
  await expect(interna).toBeVisible();
  await expect(interna).toContainText("COT-1002");
  await expect(interna).toContainText("Cotización");
  await expect(page.locator("header .shell-logo")).toBeHidden();
  await expect(page.locator("header .shell-crear")).toBeHidden();
  await expect(page.getByRole("link", { name: "Volver a la lista" })).toBeHidden();
  // El buscador es un ícono de 44 px que al tocarlo ocupa la barra.
  const buscador = page.getByLabel("Búsqueda global");
  expect((await page.locator("header .shell-buscar").boundingBox())!.width).toBeLessThanOrEqual(48);
  await buscador.click();
  expect((await page.locator("header .shell-buscar").boundingBox())!.width).toBeGreaterThan(300);
  await buscador.blur();
  // La flecha vuelve a la lista.
  await interna.getByRole("link", { name: "Volver" }).click();
  await expect(page).toHaveURL(/\/cotizaciones(\?.*)?$/);
  await expect(interna).toHaveCount(0);
  // En un formulario, el título va en la barra y la flecha lleva a donde iría «Cancelar».
  await page.goto("/cuentas/nueva");
  await expect(interna).toContainText("Nueva cuenta");
  await expect(interna.getByRole("link", { name: "Volver" })).toHaveAttribute("href", "/cuentas");
});

test("en el celular la ficha deja una acción principal y «Más» abre las demás en una hoja", async ({ page }) => {
  await page.goto("/cuentas");
  await page.locator("main [data-fila] a").first().click();
  const acciones = page.locator(".acciones");
  // Una sola acción destacada, a lo ancho, y «Más» al lado.
  const principal = acciones.locator(".acciones-principal").getByRole("link", { name: "Registrar actividad" });
  await expect(principal).toBeVisible();
  const mas = acciones.getByRole("button", { name: "Más" });
  expect((await principal.boundingBox())!.width).toBeGreaterThan((await mas.boundingBox())!.width * 1.5);
  // Las demás no se ven hasta abrir la hoja.
  const hoja = page.getByRole("dialog", { name: "Más acciones" });
  await expect(hoja).toBeHidden();
  await mas.click();
  await expect(hoja).toBeVisible();
  for (const nombre of ["Oportunidad", "Contacto", "Editar"]) await expect(hoja.getByRole("link", { name: nombre })).toBeVisible();
  const eliminar = hoja.getByRole("button", { name: /Eliminar/ });
  await expect(eliminar).toContainText("Eliminar");
  // Filas altas, y la hoja pegada al borde inferior.
  // (La hoja sube con una animación: se espera a que llegue.)
  await expect.poll(async () => {
    const caja = (await hoja.boundingBox())!;
    return Math.abs(caja.y + caja.height - page.viewportSize()!.height);
  }).toBeLessThan(2);
  expect((await eliminar.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  // Eliminar pide confirmación sin cerrar la hoja; «Volver» no borra nada.
  await eliminar.click();
  await page.getByRole("dialog").getByRole("button", { name: "Volver" }).click();
  await expect(hoja).toBeVisible();
  // Tocar fuera la cierra.
  await page.mouse.click(180, 60);
  await expect(hoja).toBeHidden();
  // Un enlace de la hoja navega y la hoja no queda abierta.
  await mas.click();
  await hoja.getByRole("link", { name: "Editar" }).click();
  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}\/editar/);
  // Las pestañas usan el nombre corto.
  await page.goBack();
  await expect(page.getByRole("tab", { name: "Historial", exact: true })).toBeAttached();
});

test("en el celular las líneas de la cotización son filas compactas y se editan en una hoja", async ({ page }) => {
  await page.goto("/cotizaciones?q=COT-1002");
  await page.locator("main [data-fila] a", { hasText: "COT-1002" }).click();
  const linea = page.locator("li.linea").first();
  const fila = linea.locator("button.linea-fila");
  const hoja = linea.locator(".linea-hoja");
  const cantidad = hoja.getByLabel("Cantidad");
  // La fila resume la línea; los campos no están a la vista hasta tocarla.
  await expect(fila).toContainText("400 ×");
  await expect(cantidad).toBeHidden();
  expect((await fila.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await fila.tap();
  await expect(cantidad).toBeVisible();
  await expect.poll(async () => {
    const caja = await hoja.boundingBox();
    return caja ? Math.round(page.viewportSize()!.height - (caja.y + caja.height)) : -1;
  }).toBe(0);
  for (const boton of ["Una unidad menos", "Una unidad más"]) {
    const caja = await hoja.getByRole("button", { name: boton }).boundingBox();
    expect(Math.min(caja!.width, caja!.height), boton).toBeGreaterThanOrEqual(44);
  }
  // «+» suma una unidad y el total de la hoja lo sigue antes de guardar.
  const total = hoja.getByTestId("total-en-hoja");
  const antes = await total.textContent();
  await hoja.getByRole("button", { name: "Una unidad más" }).tap();
  await expect(cantidad).toHaveValue("401");
  await expect(total).not.toHaveText(antes!);
  // Cerrar sin guardar descarta el cambio.
  await page.keyboard.press("Escape");
  await expect(cantidad).toBeHidden();
  await fila.tap();
  await expect(cantidad).toHaveValue("400");
  await expect(total).toHaveText(antes!);
  // Guardar cierra la hoja y la fila muestra la cantidad nueva. Se deja como estaba.
  await hoja.getByRole("button", { name: "Una unidad más" }).tap();
  await hoja.getByRole("button", { name: "Guardar" }).tap();
  await expect(cantidad).toBeHidden();
  await expect(fila).toContainText("401 ×");
  await fila.tap();
  await hoja.getByRole("button", { name: "Una unidad menos" }).tap();
  await hoja.getByRole("button", { name: "Guardar" }).tap();
  await expect(fila).toContainText("400 ×");
  // Agregar producto: el formulario aparece al pedirlo.
  await expect(page.locator("#ql-product")).toBeHidden();
  await page.getByRole("button", { name: "Agregar producto" }).tap();
  await expect(page.locator("#ql-product")).toBeVisible();
});

test("en el celular el formulario largo muestra lo esencial y pliega el resto por partes", async ({ page }) => {
  await page.goto("/cuentas/nueva");
  await expect(page.getByText("Lo esencial", { exact: true })).toBeVisible();
  // Los obligatorios y los de uso diario están a la vista; el resto, plegado.
  for (const campo of ["#f-name", "#f-account_type", "#f-industry", "#f-phone", "#f-billing_city"]) await expect(page.locator(campo)).toBeVisible();
  for (const campo of ["#f-market", "#f-tax_id", "#f-email", "#f-payment_terms"]) await expect(page.locator(campo)).toBeHidden();
  const parte = page.getByRole("button", { name: /Contacto y facturación/ });
  await expect(parte).toContainText("5 campos");
  await expect(parte).toHaveAttribute("aria-expanded", "false");
  expect((await parte.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await parte.tap();
  await expect(parte).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#f-email")).toBeVisible();
  // Lo escrito en una parte se conserva al plegarla, y un error la vuelve a abrir.
  await page.locator("#f-email").fill("correo-malo");
  await parte.tap();
  await expect(page.locator("#f-email")).toBeHidden();
  await page.getByLabel(/Nombre de la cuenta/).fill(unico("Cuenta por partes"));
  await page.locator("#f-industry").selectOption({ label: "Canal Constructores" });
  await page.getByRole("button", { name: "Guardar cuenta" }).tap();
  await expect(page.locator("#f-email")).toBeVisible();
  await expect(page.locator("#f-email")).toHaveValue("correo-malo");
  await page.locator("#f-email").fill("compras@ejemplo.com");
  await page.getByRole("button", { name: "Guardar cuenta" }).tap();
  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);
  // Al editar, cada parte dice cuántos de sus campos tienen datos.
  await page.goto(`${page.url()}/editar`);
  await expect(page.getByRole("button", { name: /Contacto y facturación/ })).toContainText("1 de 5 con datos");
});

test("en el celular la fila tocada queda marcada mientras carga su pantalla", async ({ page }) => {
  await page.goto("/cuentas");
  await page.waitForLoadState("networkidle");
  const fila = page.locator("main [data-fila]").first();
  const fondo = () => fila.evaluate((el) => getComputedStyle(el).backgroundColor);
  const reposo = await fondo();
  // La ficha tarda: su respuesta se retiene hasta que se compruebe la marca.
  let soltar = () => {};
  const espera = new Promise<void>((listo) => { soltar = listo; });
  await page.route(/\/cuentas\/[0-9a-f-]{36}/, async (ruta) => {
    await espera;
    await ruta.continue();
  });
  await fila.locator("a").tap();
  await expect(fila.locator("[data-pendiente]")).toBeAttached();
  expect(await fondo()).not.toBe(reposo);
  await expect(page).toHaveURL("/cuentas");
  soltar();
  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);
});

test("al abrir una ficha sale su silueta de carga, y al cambiar de pestaña dentro de la ficha no", async ({ page }) => {
  await page.goto("/cuentas");
  await page.waitForLoadState("networkidle");
  // Anota si la silueta llegó a pintarse, aunque dure un instante.
  const vigilar = () => page.evaluate(() => {
    const w = window as unknown as { silueta: boolean };
    w.silueta = false;
    new MutationObserver(() => { if (document.querySelector("[data-testid=ficha-cargando]")) w.silueta = true; })
      .observe(document.body, { childList: true, subtree: true });
  });
  const vista = () => page.evaluate(() => (window as unknown as { silueta: boolean }).silueta);
  await vigilar();
  await page.locator("main [data-fila] a").first().tap();
  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);
  await expect(page.getByTestId("barra-interna")).toBeVisible();
  expect(await vista()).toBe(true);
  await vigilar();
  await page.getByRole("tab", { name: "Detalles" }).or(page.getByRole("link", { name: "Detalles" })).first().tap();
  await expect(page).toHaveURL(/tab=detalles/);
  await page.waitForLoadState("networkidle");
  expect(await vista()).toBe(false);
});


test("cotización en celular: el estado es una fila que abre los pasos en una hoja; elegir uno lo cambia", async ({ page }) => {
  await page.goto("/cotizaciones?q=COT-1004");
  await page.locator("a[href^='/cotizaciones/']").filter({ hasText: "COT-1004", visible: true }).first().click();
  await expect(page).toHaveURL(/\/cotizaciones\/[0-9a-f-]{36}/);

  // La ruta horizontal de computador no aparece ni hay desborde lateral.
  await expect(page.getByRole("list", { name: "Estado" })).toBeHidden();
  const fila = page.getByTestId("fase-movil").getByRole("button", { name: /^Estado/ });
  await expect(fila).toBeVisible();
  const antes = (await fila.locator(".fase-valor").textContent())!;
  await fila.click();
  const hoja = page.getByRole("dialog", { name: "Estado" });
  await expect(hoja).toBeVisible();
  await expect(hoja.getByRole("button")).toHaveCount(7);
  await expect(hoja.locator("[aria-current]")).toContainText(antes);
  await expect(hoja.locator("[aria-current]")).toBeDisabled();

  const destino = antes === "En revisión" ? "Borrador" : "En revisión";
  await hoja.getByRole("button", { name: destino }).click();
  await expect(hoja).toBeHidden();
  await expect(fila.locator(".fase-valor")).toHaveText(destino);
  await expect(page.locator(".error-text")).toHaveCount(0);
  const ancho = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(ancho[0]).toBeLessThanOrEqual(ancho[1]);
});

// El modo sin conexión sigue la misma regla de celular que el resto del CRM: secciones en la barra de abajo, flecha
// de volver y título arriba en las pantallas internas, y «Cancelar / Guardar» fijo abajo en los formularios.
test("sin conexión en el celular: secciones abajo, volver arriba y guardar fijo en los formularios", async ({ page }) => {
  const captura = process.env.CAPTURAS_SIN_CONEXION;
  await page.goto("/sin-conexion");
  await page.getByRole("button", { name: "Preparar la semana" }).click();
  await expect(page.getByText(/^Descargado hoy, /)).toBeVisible();

  const barra = page.getByRole("navigation", { name: "Lo descargado" });
  await expect(barra.getByRole("tab")).toHaveCount(5);
  await expect(barra.getByRole("tab", { name: "Agenda" })).toHaveAttribute("aria-selected", "true");
  const cabe = await barra.evaluate((nav) => [...nav.querySelectorAll("button > span:first-of-type")].every((s) => s.scrollWidth <= (s.parentElement as HTMLElement).clientWidth));
  expect(cabe).toBe(true);
  if (captura) await page.screenshot({ path: `${captura}/sc-1-agenda.png` });

  await barra.getByRole("tab", { name: "Clientes" }).click();
  await expect(barra.getByRole("tab", { name: "Clientes" })).toHaveAttribute("aria-selected", "true");
  const fila = page.getByRole("tabpanel").getByRole("button", { name: /Almacenes Casa Viva/ });
  await fila.click();

  // Ficha del cliente: su nombre y la flecha de volver quedan en la barra de arriba; el «Volver» del contenido no sale.
  const arriba = page.getByRole("banner");
  await expect(arriba.getByText("Almacenes Casa Viva")).toBeVisible();
  await expect(arriba.getByRole("heading", { level: 1, name: "Consulta sin señal" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Volver", exact: true })).toHaveCount(1);
  await expect(barra).toBeVisible();
  // Acciones de la ficha: una principal a todo el ancho y «Más», que abre las otras en una hoja desde abajo.
  const principal = page.getByRole("button", { name: "Registrar actividad" });
  await expect(principal).toHaveCount(1);
  const medida = (await principal.boundingBox())!;
  expect(medida.height).toBeGreaterThanOrEqual(44);
  expect(medida.width).toBeGreaterThan(page.viewportSize()!.width / 2);
  await expect(page.getByRole("button", { name: "Cotizar" })).toBeHidden();
  if (captura) await page.screenshot({ path: `${captura}/sc-2-cliente.png` });
  await page.getByRole("button", { name: "Más", exact: true }).click();
  const hoja = page.getByRole("dialog", { name: "Más acciones" });
  await expect(hoja.getByRole("button", { name: "Cotizar" })).toBeVisible();
  await expect(hoja.getByRole("button", { name: "Ver precios de este cliente" })).toBeVisible();
  await expect(hoja.getByRole("button", { name: "Registrar actividad" })).toHaveCount(0);
  if (captura) await page.screenshot({ path: `${captura}/sc-2b-mas.png` });
  await page.keyboard.press("Escape");
  await expect(hoja).toBeHidden();

  await expect(page.getByText(/^Descargado hoy, /)).toBeHidden();

  // Formulario: la barra de secciones se va y «Cancelar / Guardar» ocupa el ancho, a la vista sin desplazarse.
  await page.getByRole("button", { name: "Registrar actividad" }).click();
  await expect(arriba.getByText("Registrar actividad")).toBeVisible();
  await expect(barra).toHaveCount(0);
  const guardar = page.getByRole("button", { name: "Guardar", exact: true });
  await expect(guardar).toBeInViewport();
  const caja = (await guardar.boundingBox())!;
  expect(caja.height).toBeGreaterThanOrEqual(44);
  expect(caja.width).toBeGreaterThan(page.viewportSize()!.width / 3);
  if (captura) await page.screenshot({ path: `${captura}/sc-3-formulario.png` });

  // La flecha de arriba cierra el formulario y vuelve a la ficha; otra vez, a la lista.
  await arriba.getByRole("button", { name: "Volver" }).click();
  await expect(arriba.getByText("Almacenes Casa Viva")).toBeVisible();
  await arriba.getByRole("button", { name: "Volver" }).click();
  await expect(arriba.getByRole("heading", { level: 1, name: "Consulta sin señal" })).toBeVisible();
  await expect(fila).toBeVisible();

  await page.getByRole("button", { name: "Nuevo cliente" }).click();
  await expect(arriba.getByText("Nuevo cliente")).toBeVisible();
  // Formulario largo: «Guardar» está a la vista, pegado abajo, sin haber bajado por la página.
  const guardarCliente = page.getByRole("button", { name: "Guardar cliente" });
  await expect(guardarCliente).toBeInViewport();
  const abajo = (await guardarCliente.boundingBox())!;
  expect(abajo.y + abajo.height).toBeGreaterThan(page.viewportSize()!.height - 90);
  if (captura) await page.screenshot({ path: `${captura}/sc-4-cliente-nuevo.png` });
  await page.getByRole("button", { name: "Cancelar" }).click();
  await barra.getByRole("tab", { name: "Productos" }).click();
  // Como en línea: se agrega a la selección y de ahí se cotiza. El botón de la selección no tapa la barra de secciones.
  await page.getByTestId("fila-agregar").first().click();
  const seleccion = page.getByRole("button", { name: /^Selección/ });
  await expect(seleccion).toBeInViewport();
  const cajaSel = (await seleccion.boundingBox())!;
  const cajaBarra = (await barra.boundingBox())!;
  expect(cajaSel.y + cajaSel.height).toBeLessThanOrEqual(cajaBarra.y + 1);
  await seleccion.click();
  await page.getByTestId("seleccion-cotizar").click();
  await expect(page.getByRole("button", { name: "Guardar cotización" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Guardar cotización" })).toBeInViewport();
  if (captura) await page.screenshot({ path: `${captura}/sc-5-cotizacion.png` });
});

// Señales de guardado en el celular: si tarda, el formulario lo explica; al llegar a la ficha, el ✓ confirma que
// quedó, y se va solo. Si el servidor rechaza el guardado, no hay ✓.
test("al guardar en el celular: aviso si tarda y confirmación al llegar a la ficha", async ({ page }) => {
  await page.goto("/cuentas/nueva");
  const guardar = page.getByRole("button", { name: "Guardar cuenta" });

  // Sin nombre el servidor no guarda: se queda en el formulario y no confirma nada.
  await guardar.tap();
  await expect(page.getByText(/obligatori/i).first()).toBeVisible();
  await expect(page.getByTestId("guardado-ok")).toHaveCount(0);

  await page.getByLabel(/^Nombre de la cuenta/).fill("Cliente Aviso Guardado");
  await page.locator("#f-industry").selectOption({ label: "Canal Constructores" });
  // La respuesta del guardado se demora 3 s, como con mala señal.
  await page.route("**/cuentas/nueva", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await new Promise((r) => setTimeout(r, 3000));
    await route.fallback();
  });
  await guardar.tap();
  await expect(page.getByRole("button", { name: "Guardando…" })).toBeVisible();
  await expect(page.getByText("Sigue guardando. Con señal lenta puede tardar un poco; no cierres la app.")).toBeVisible();
  if (process.env.CAPTURAS_SIN_CONEXION) await page.screenshot({ path: `${process.env.CAPTURAS_SIN_CONEXION}/g-1-lento.png` });

  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}$/);
  const aviso = page.getByTestId("guardado-ok");
  await expect(aviso).toHaveText("Cuenta guardada");
  if (process.env.CAPTURAS_SIN_CONEXION) await page.screenshot({ path: `${process.env.CAPTURAS_SIN_CONEXION}/g-2-guardada.png` });
  await expect(aviso).toBeHidden({ timeout: 8000 });

  // Al volver a abrir la ficha no vuelve a salir.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Cliente Aviso Guardado" })).toBeVisible();
  await expect(page.getByTestId("guardado-ok")).toHaveCount(0);
});

// Después de guardar o cancelar, el formulario no queda «detrás» de la ficha: el gesto de volver lleva a la lista.
// Antes regresaba al formulario ya cerrado, con el aviso de guardado pegado arriba.
test("tras guardar o cancelar una edición, volver lleva a la lista y no al formulario", async ({ page }) => {
  const abrirEditar = async () => {
    await page.locator("main").getByRole("button", { name: /^Más/ }).first().tap();
    await page.getByRole("dialog").getByRole("link", { name: "Editar" }).tap();
    await expect(page).toHaveURL(/\/editar$/);
  };
  await page.goto("/cuentas");
  await page.locator("main a[href^='/cuentas/']:not([href*='importar']):not([href$='nueva']):not([href*='listas'])").first().tap();
  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}$/);
  const ficha = page.url();

  // Cancelar: vuelve a la ficha, y de ahí atrás es la lista.
  await abrirEditar();
  await page.getByRole("link", { name: "Cancelar" }).tap();
  await expect(page).toHaveURL(ficha);
  await expect(page.getByRole("button", { name: "Guardar cuenta" })).toHaveCount(0);

  // Guardar: queda la ficha con su aviso, que se va solo.
  await abrirEditar();
  await page.getByRole("button", { name: "Guardar cuenta" }).tap();
  await expect(page).toHaveURL(ficha);
  await expect(page.getByTestId("guardado-ok")).toHaveText("Cuenta guardada");
  await expect(page.locator("main").getByRole("button", { name: /^Más/ }).first()).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/cuentas(\?.*)?$/);
  await expect(page.getByRole("button", { name: "Guardar cuenta" })).toHaveCount(0);
  await expect(page.getByTestId("guardado-ok")).toBeHidden({ timeout: 8000 });
});

test("contacto nuevo en el celular: se importa la tarjeta de la agenda, la cuenta se confirma y avisa si ya existe", async ({ page }) => {
  // Una cuenta que exista, para que la empresa de la agenda la encuentre.
  await page.goto("/cuentas");
  const cuenta = (await page.locator('main [data-fila] a[href^="/cuentas/"]').first().innerText()).split("\n")[0].trim();
  const apellido = unico("Importado").replace(/\s/g, "");
  const correo = `${apellido.toLowerCase()}@agenda.test`;
  // La tarjeta como la comparte Contactos en iPhone: nombre partido, celular marcado, un fijo y el cargo.
  const tarjeta = ["BEGIN:VCARD", "VERSION:3.0", `N:${apellido};Julián Andrés;;;`, `FN:Julián Andrés ${apellido}`, `ORG:${cuenta};`, "TITLE:Jefe de compras",
    "TEL;type=CELL;type=VOICE;type=pref:+57 310 555 0142", "TEL;type=WORK;type=VOICE:(604) 444 1234", `item1.EMAIL;type=INTERNET;type=pref:${correo}`, "END:VCARD"].join("\r\n");
  const importar = async () => {
    await page.goto("/contactos/nuevo");
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Importar contacto" }).tap();
    // Este navegador no abre la agenda: sube la hoja con el camino de la tarjeta.
    await expect(page.getByText("Importar desde tu teléfono")).toBeVisible();
    await page.getByLabel("Tarjeta de contacto").setInputFiles({ name: "contacto.vcf", mimeType: "text/vcard", buffer: Buffer.from(tarjeta, "utf8") });
    await expect(page.getByTestId("importar-listo")).toContainText("Nombres, Apellidos, Celular, Teléfono, Correo, Cargo");
  };
  await importar();
  await expect(page.locator("#f-first_name")).toHaveValue("Julián Andrés");
  await expect(page.locator("#f-last_name")).toHaveValue(apellido);
  await expect(page.locator("#f-mobile")).toHaveValue("+57 310 555 0142");
  await expect(page.locator("#f-email")).toHaveValue(correo);
  await expect(page.locator('input[name="phone"]')).toHaveValue("(604) 444 1234");
  await expect(page.locator('input[name="title"]')).toHaveValue("Jefe de compras");
  // La cuenta no se asigna sola: la propone y se confirma con un toque.
  await expect(page.locator('input[name="account_id"]')).toHaveValue("");
  await expect(page.getByTestId("importar-cuenta")).toContainText(cuenta);
  await page.getByRole("button", { name: "Sí, esta" }).tap();
  await expect(page.locator('input[name="account_id"]')).not.toHaveValue("");
  await expect(page.getByTestId("importar-cuenta")).toHaveCount(0);
  await page.getByRole("button", { name: "Guardar contacto" }).tap();
  await expect(page.getByTestId("guardado-ok")).toHaveText("Contacto guardado");

  // La misma persona otra vez: avisa antes de guardar, con el enlace al que ya existe.
  await importar();
  await expect(page.getByTestId("importar-repetido").getByRole("link", { name: new RegExp(apellido, "i") })).toBeVisible();
});

test("prospecto nuevo en Android: abre la agenda, pregunta cuál celular y llena la empresa", async ({ page }) => {
  // El selector de contactos de Android, simulado: una persona con dos celulares.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "contacts", {
      configurable: true,
      value: { select: async () => [{ name: ["Laura Pineda Ossa"], tel: ["310 555 0199", "+57 320 555 0177"], email: ["laura@agenda.test"] }] },
    });
  });
  await page.goto("/prospectos/nuevo");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Importar contacto" }).tap();
  await expect(page.getByText("¿Cuál celular?")).toBeVisible();
  await page.getByLabel("+57 320 555 0177").check();
  await page.getByRole("button", { name: "Usar estos datos" }).tap();
  await expect(page.locator("#f-first_name")).toHaveValue("Laura");
  await expect(page.locator("#f-last_name")).toHaveValue("Pineda Ossa");
  await expect(page.locator("#f-mobile")).toHaveValue("+57 320 555 0177");
  await expect(page.locator('input[name="email"]')).toHaveValue("laura@agenda.test");
  // Texto pegado: también sirve, y aquí la empresa va directo a su campo.
  await page.evaluate(() => Object.defineProperty(navigator, "contacts", { configurable: true, value: undefined }));
  await page.getByRole("button", { name: "Importar contacto" }).tap();
  await page.getByRole("button", { name: "Pegar un contacto copiado" }).tap();
  await page.getByLabel("Contacto copiado").fill("Mauricio Ospina\nDepósito San Miguel\nCelular: 311 555 0101\nmauricio@agenda.test");
  await page.getByRole("button", { name: "Usar estos datos" }).tap();
  await expect(page.locator("#f-last_name")).toHaveValue("Ospina");
  await expect(page.locator('input[name="company"]')).toHaveValue("Depósito San Miguel");
  await expect(page.locator("#f-mobile")).toHaveValue("311 555 0101");
});

test("Inicio en el celular: las filas de sus tarjetas se abren tocando cualquier parte, no solo el nombre", async ({ page }) => {
  const tarjeta = (titulo: string) => page.locator("section", { has: page.getByRole("heading", { name: titulo }) });
  // Se toca el borde derecho de la fila (la fecha o la flecha), lejos del nombre.
  const tocarDerecha = async (fila: import("@playwright/test").Locator) => {
    await fila.scrollIntoViewIfNeeded();
    const caja = (await fila.boundingBox())!;
    await fila.click({ position: { x: caja.width - 14, y: caja.height / 2 } });
  };

  await page.goto("/inicio");
  await tocarDerecha(tarjeta("Mis cuentas recientes").getByRole("listitem").first());
  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);

  await page.goto("/inicio");
  await tocarDerecha(tarjeta("Mis oportunidades abiertas").getByRole("listitem").first());
  await expect(page).toHaveURL(/\/oportunidades\/[0-9a-f-]{36}/);

  await page.goto("/inicio");
  await tocarDerecha(tarjeta("Próximas reuniones").getByRole("listitem").first());
  await expect(page).toHaveURL(/\/actividades\/[0-9a-f-]{36}/);

  // «Para hoy»: la fila abre la actividad, pero la casilla sigue marcando sin salir de Inicio.
  await page.goto("/inicio");
  const tarea = tarjeta("Para hoy").getByRole("listitem").first();
  // El área de toque de la casilla (44 px) es su etiqueta: se toca ahí, como con el dedo.
  await tarea.locator("label.toque").click();
  await expect(tarea.getByRole("checkbox")).toBeChecked();
  await expect(page).toHaveURL(/\/inicio$/);
  await tarea.locator("label.toque").click();
  await expect(tarea.getByRole("checkbox")).not.toBeChecked();
  await page.goto("/inicio");
  const fila = tarjeta("Para hoy").getByRole("listitem").first();
  await fila.scrollIntoViewIfNeeded();
  const caja = (await fila.boundingBox())!;
  await fila.click({ position: { x: caja.width / 2, y: 46 } });
  await expect(page).toHaveURL(/\/actividades\/[0-9a-f-]{36}/);
});

test("Productos en el celular: el panel de precios y el de la selección caben en la pantalla y se leen", async ({ page }) => {
  await page.goto("/productos");
  // Selección con nombres y referencias largos, como los del catálogo real (se guarda en el dispositivo).
  await page.evaluate(() => {
    const ids = [...new Set([...document.querySelectorAll('a[href^="/productos/"]')].map((a) => a.getAttribute("href")!.split("/")[2].split("?")[0]).filter((x) => /^[0-9a-f-]{36}$/.test(x)))].slice(0, 5);
    const nombres = ["Americana Premium Derecha 152x75 CF Blanco-KT-CP", "Barra Quartzstone 160x90 cm Blanco Polar - sin Perforacion Cubierta", "Lavamanos Oslo 48x38 Brillante Blanco", "Mueble de baño flotante 60 cm", "Plato de ducha 90 x 90"];
    localStorage.removeItem("firplak:precios");
    localStorage.setItem("firplak:seleccion", JSON.stringify({ owner: null, items: ids.map((id, i) => ({ id, name: nombres[i], code: "VTIN01-0035-020-0100", qty: i + 1 })) }));
  });
  await page.goto("/productos");
  const ancho = page.viewportSize()!.width;
  const alto = page.viewportSize()!.height;

  // El panel para elegir lista queda completo dentro de la pantalla.
  await page.getByTestId("precios-selector").click();
  const listas = page.getByRole("dialog", { name: "Elegir lista de precios" });
  const cajaListas = (await listas.boundingBox())!;
  expect(cajaListas.x).toBeGreaterThanOrEqual(0);
  expect(cajaListas.x + cajaListas.width).toBeLessThanOrEqual(ancho);
  await listas.getByRole("button", { name: /Lista estándar COP/ }).click();
  await expect(page).toHaveURL(/lista=/);

  // La selección abre como hoja desde abajo: no pasa del alto de la pantalla y título y botones quedan a la vista.
  await page.getByRole("button", { name: /^Selección/ }).click();
  const panel = page.getByRole("dialog", { name: "Productos seleccionados" });
  const caja = (await panel.boundingBox())!;
  expect(caja.y).toBeGreaterThanOrEqual(0);
  expect(Math.round(caja.y + caja.height)).toBeLessThanOrEqual(alto);
  await expect(panel.getByRole("heading", { name: "Productos seleccionados" })).toBeInViewport({ ratio: 1 });
  await expect(panel.getByRole("link", { name: "Convertir en cotización" })).toBeInViewport({ ratio: 1 });
  await expect(panel.getByRole("link", { name: "Hacer pedido" })).toBeInViewport({ ratio: 1 });
  await expect(panel.getByTestId("seleccion-totales")).toBeInViewport({ ratio: 1 });

  // Cada producto: el nombre usa el ancho de la fila (no una columna angosta) y la cantidad va debajo.
  const fila = panel.getByTestId("seleccion-fila").first();
  const nombre = (await fila.getByText("Americana Premium Derecha 152x75 CF Blanco-KT-CP").boundingBox())!;
  const cantidad = (await fila.getByRole("spinbutton").boundingBox())!;
  expect(nombre.width).toBeGreaterThan(ancho * 0.6);
  expect(nombre.height).toBeLessThanOrEqual(50);
  expect(cantidad.y).toBeGreaterThanOrEqual(nombre.y + nombre.height);
  await fila.getByRole("button", { name: /Una más de/ }).click();
  await expect(fila.getByRole("spinbutton")).toHaveValue("2");
  await panel.getByRole("button", { name: "Vaciar" }).click();
});

test("Actividades en el celular: controles a la medida del dedo, «Pendientes» de un toque y completar desde la ficha", async ({ page }) => {
  // Agenda · Calendario · Lista: las opciones llenan el control (antes eran pastillas de 30 px con un hueco debajo).
  await page.goto("/actividades");
  const vistas = page.getByRole("group", { name: "Vista" });
  const control = (await vistas.boundingBox())!;
  const opcion = (await vistas.getByRole("link", { name: "Agenda" }).boundingBox())!;
  expect(control.height).toBeGreaterThanOrEqual(44);
  expect(control.height - opcion.height).toBeLessThanOrEqual(6);

  // Lista: «Pendientes» quita completadas y canceladas, y se quita tocándolo otra vez.
  await page.goto("/actividades?vista=lista");
  await expect(page.getByText("Completada").first()).toBeVisible();
  await page.getByTestId("solo-pendientes").click();
  await expect(page).toHaveURL(/status/);
  await expect(page.getByTestId("solo-pendientes")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(/^Completada/)).toHaveCount(0);
  await page.getByTestId("solo-pendientes").click();
  await expect(page).not.toHaveURL(/status/);

  // Agenda: tocar la fila abre la ficha y ahí se completa de un toque, sin pasar por «Editar».
  await page.goto("/actividades");
  const fila = page.getByRole("listitem").filter({ hasText: "Llevar muestra física al hotel" }).first();
  await fila.scrollIntoViewIfNeeded();
  const caja = (await fila.boundingBox())!;
  await fila.click({ position: { x: caja.width / 2, y: 46 } });
  await expect(page).toHaveURL(/\/actividades\/[0-9a-f-]{36}/);
  await page.getByTestId("actividad-estado").filter({ hasText: "Marcar completada" }).first().click();
  await expect(page.getByText("Completada").first()).toBeVisible();
  // Y se puede reabrir (queda en «Más» en el celular).
  await page.locator(".acciones-mas").click();
  await page.getByTestId("actividad-estado").filter({ hasText: "Reabrir" }).click();
  await expect(page.getByTestId("actividad-estado").filter({ hasText: "Marcar completada" }).first()).toBeVisible();
});

test("Productos en el celular: De Línea · Sobre Pedido llena su control", async ({ page }) => {
  await page.goto("/productos");
  const grupo = page.getByRole("group", { name: "Tipo TOC" });
  await grupo.getByRole("link", { name: "De Línea" }).click();
  await expect(page).toHaveURL(/toc_type/);
  const control = (await grupo.boundingBox())!;
  const opcion = (await grupo.getByRole("link", { name: "De Línea" }).boundingBox())!;
  expect(control.height).toBeGreaterThanOrEqual(44);
  expect(control.height - opcion.height).toBeLessThanOrEqual(6);
});

test("Visita en el celular: se registra desde la ficha del cliente con enfoque y observaciones, y nace completada", async ({ page }) => {
  await page.goto("/cuentas");
  await page.getByRole("link", { name: "Almacenes Casa Viva" }).first().click();
  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);
  const observacion = unico("Atendió la jefe de compras; piden muestra de mesón");

  // Los seis tipos caben a lo ancho sin desbordar.
  const tipos = page.getByRole("tablist").filter({ has: page.getByRole("tab", { name: "Visita" }) });
  await tipos.scrollIntoViewIfNeeded();
  expect(await tipos.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await tipos.getByRole("tab", { name: "Visita" }).click();

  // Asunto opcional, fecha de hoy puesta, enfoque opcional con casillas a la medida del dedo.
  const hoy = await page.getByLabel("Fecha de la visita").inputValue();
  expect(hoy).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  const banos = page.locator("label.enfoque-opcion", { hasText: "Baños" });
  expect((await banos.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await banos.click();
  await page.locator("label.enfoque-opcion", { hasText: "Cocinas" }).click();
  await page.getByLabel("Observaciones").fill(observacion);
  await page.getByRole("button", { name: "Registrar visita" }).click();

  // Queda en la línea de tiempo como visita, con su enfoque, y ya completada (no entre los pendientes).
  const registrada = page.getByRole("listitem").filter({ hasText: observacion });
  await expect(registrada).toBeVisible();
  await expect(registrada).toContainText("Visita");
  await expect(registrada).toContainText("Baños");
  await expect(registrada).toContainText("Cocinas");
  await expect(registrada).not.toContainText("Labores");
  await expect(registrada.getByRole("checkbox")).toHaveCount(0);

  // En la lista de actividades aparece como «Visita · Completada».
  await page.goto("/actividades?vista=lista&q=Visita");
  await expect(page.getByText("Visita").first()).toBeVisible();
});

test("Visita desde el botón «+» en el celular: abre el formulario con el tipo, el asunto y el estado ya puestos", async ({ page }) => {
  await page.goto("/inicio");
  await page.getByRole("button", { name: "Crear" }).click();
  await page.getByRole("link", { name: "Visita", exact: true }).click();
  await expect(page).toHaveURL(/\/actividades\/nueva\?tipo=visit/);
  await expect(page.locator('input[name="subject"]')).toHaveValue("Visita");
  await expect(page.locator('select[name="activity_type"]')).toHaveValue("visit");
  await expect(page.locator('input[name="focus_lines"]')).toHaveCount(6);
  // Una visita siempre queda completada: no se pregunta el estado ni lo que no aplica (prioridad, horario, llamada).
  for (const name of ["status", "priority", "start_at", "end_at", "call_result", "duration_minutes"]) {
    await expect(page.locator(`[name="${name}"]`)).toHaveCount(0);
  }
  // Con otro tipo vuelven, y «En curso» ya no existe; al volver a Visita se esconden otra vez.
  await page.locator('select[name="activity_type"]').selectOption("meeting");
  await expect(page.locator('select[name="status"] option:not([value=""])')).toHaveText(["Pendiente", "Completada", "Cancelada"]);
  await page.locator('select[name="activity_type"]').selectOption("visit");
  await expect(page.locator('select[name="status"]')).toHaveCount(0);
  // Sin decir a quién se visitó no se guarda: el aviso sale en la cuenta.
  await page.getByRole("button", { name: "Guardar actividad" }).click();
  await expect(page.getByText("Elige a quién se visitó: una cuenta, una oportunidad, un prospecto o un contacto.")).toBeVisible();
  await expect(page).toHaveURL(/\/actividades\/nueva/);
  await page.locator("#f-account_id").fill("a");
  await page.locator('ul[role="listbox"] [role="option"]').first().click();
  await page.getByRole("button", { name: "Guardar actividad" }).click();
  await expect(page).toHaveURL(/\/actividades\/[0-9a-f-]{36}/);
  await expect(page.getByText("Completada").first()).toBeVisible();
});

test("Productos en el celular: deslizar la fila a la izquierda agrega a la selección; el botón «+» hace lo mismo", async ({ page }) => {
  await page.goto("/productos");
  // El gesto lo arma la página al terminar de cargar.
  await page.waitForLoadState("networkidle");
  const row = page.getByTestId("fila-producto").first();
  await row.scrollIntoViewIfNeeded();
  const plus = row.getByTestId("fila-agregar");
  expect((await plus.boundingBox())!.width).toBeGreaterThanOrEqual(44);
  const swipe = async (distance: number) => {
    const box = (await row.boundingBox())!;
    const y = box.y + box.height / 2;
    const x = box.x + box.width * 0.6;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - distance, y + 2, { steps: 8 });
    await page.mouse.up();
  };

  // Deslizar un poco deja «Agregar +1» a la vista, sin entrar al producto.
  await swipe(110);
  await expect(row).toHaveAttribute("data-abierta");
  await expect(page).toHaveURL(/\/productos(\?|$)/);
  await expect(row.getByTestId("desliza-quitar")).toHaveCount(0);
  await row.getByTestId("desliza-agregar").click();
  await expect(plus).toHaveText("×1");
  await expect(row).not.toHaveAttribute("data-abierta");
  await expect(page.getByTestId("seleccion-cuenta")).toHaveText("1");

  // Deslizar hasta más de la mitad agrega de una vez.
  await swipe(240);
  await expect(plus).toHaveText("×2");
  await expect(row).not.toHaveAttribute("data-abierta");

  // El botón «+» suma con un toque; ya en la selección, deslizar ofrece también «Quitar».
  await plus.click();
  await expect(plus).toHaveText("×3");
  await swipe(110);
  await row.getByTestId("desliza-quitar").click();
  await expect(plus).not.toContainText("×");
  await expect(page.getByTestId("seleccion-cuenta")).toHaveCount(0);

  // Un toque normal sigue abriendo el producto.
  await row.locator(".fila-enlace").click({ position: { x: 10, y: 5 } });
  await expect(page).toHaveURL(/\/productos\/[0-9a-f-]{36}/);
});

test("en el celular la ficha se toca por filas: relacionados, la cuenta de la oportunidad, «Ya realizada» y «Guardar»", async ({ page }) => {
  await page.goto("/cuentas");
  await page.getByRole("link", { name: "Almacenes Casa Viva" }).first().click();
  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);

  // «Ya realizada» y «Guardar» a la medida del dedo.
  const tipos = page.getByRole("tablist").filter({ has: page.getByRole("tab", { name: "Llamada" }) });
  await tipos.scrollIntoViewIfNeeded();
  await tipos.getByRole("tab", { name: "Llamada" }).click();
  const casilla = page.locator("label.casilla-toque", { hasText: "Ya realizada" });
  expect((await casilla.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect((await casilla.locator("input").boundingBox())!.width).toBeGreaterThanOrEqual(22);
  const guardar = page.locator("#actividad").getByRole("button", { name: "Guardar", exact: true });
  const g = (await guardar.boundingBox())!;
  expect(g.height).toBeGreaterThanOrEqual(44);
  expect(g.width).toBeGreaterThan(page.viewportSize()!.width * 0.7);

  // Relacionados: una fila tocable por registro; tocarla lejos del nombre abre la oportunidad.
  const fila = page.getByTestId("relacionados-filas").first().locator("li").first();
  await fila.scrollIntoViewIfNeeded();
  const caja = (await fila.boundingBox())!;
  expect(caja.height).toBeGreaterThanOrEqual(44);
  await page.mouse.click(caja.x + caja.width - 30, caja.y + caja.height / 2);
  await expect(page).toHaveURL(/\/(oportunidades|contactos|cotizaciones|pedidos)\/[0-9a-f-]{36}/);
});

test("en el celular, desde la oportunidad se va a la cuenta tocando su casilla y la visita propone la obra como lugar", async ({ page }) => {
  await page.goto("/oportunidades");
  await page.getByTestId("lista-filas").locator("li a").first().click();
  await expect(page).toHaveURL(/\/oportunidades\/[0-9a-f-]{36}/);
  const nombre = (await page.getByRole("heading", { level: 1 }).first().innerText()).trim();

  // La visita desde la oportunidad propone su nombre como lugar (en Constructores, la obra).
  const tipos = page.getByRole("tablist").filter({ has: page.getByRole("tab", { name: "Visita" }) });
  await tipos.scrollIntoViewIfNeeded();
  await tipos.getByRole("tab", { name: "Visita" }).click();
  expect(nombre).toContain(await page.locator("#act-visit-place").inputValue());
  expect((await page.locator("#act-visit-place").inputValue()).length).toBeGreaterThan(2);

  // La casilla «Cuenta» del encabezado se toca entera.
  const casilla = page.locator(".dato-enlace").first();
  await casilla.scrollIntoViewIfNeeded();
  const c = (await casilla.boundingBox())!;
  expect(c.height).toBeGreaterThanOrEqual(44);
  await page.mouse.click(c.x + c.width - 6, c.y + 6);
  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);
});

test("en la ficha, una lista relacionada larga muestra cinco y el resto sale con «Ver más»", async ({ page }) => {
  await page.goto("/cuentas?q=Estudio%20Lineal");
  await page.getByRole("link", { name: "Estudio Lineal Arquitectos" }).first().click();
  await expect(page).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);
  const cuenta = page.url().split("/cuentas/")[1].split("?")[0];
  // Con seis contactos nuevos la lista pasa de cinco, tenga los que tenga la demostración.
  for (let i = 0; i < 6; i++) {
    await page.goto(`/contactos/nuevo?account=${cuenta}`);
    await page.locator("#f-first_name").fill("Tope");
    await page.locator("#f-last_name").fill(unico(`Lista ${i}`));
    await page.getByRole("button", { name: "Guardar contacto" }).click();
    await expect(page).toHaveURL(/\/(contactos|cuentas)\/[0-9a-f-]{36}$/);
  }
  await page.goto(`/cuentas/${cuenta}`);
  const tarjeta = page.locator("section.card", { has: page.getByRole("heading", { name: /^Contactos/ }) });
  const filas = tarjeta.getByTestId("relacionados-filas").locator("li");
  await expect(filas.nth(5)).toBeAttached();
  await expect(filas.filter({ visible: true })).toHaveCount(5);
  await expect(tarjeta).toContainText(/5 de \d+/);
  await tarjeta.getByRole("button", { name: "Ver más" }).click();
  expect(await filas.filter({ visible: true }).count()).toBeGreaterThanOrEqual(6);
  await tarjeta.getByRole("button", { name: "Ver menos" }).click();
  await expect(filas.filter({ visible: true })).toHaveCount(5);
});
