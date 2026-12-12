import { expect, test, type Page } from "@playwright/test";
import { sesion, unico } from "./ayuda";

// Un asesor crea la cuenta como Prospecto y pide su creación como cliente; quien maneja los clientes la aprueba con
// el Código SAP (o la rechaza con el motivo). Y el pedido: el asesor lo crea, pero activarlo y enviarlo a SAP es de
// quien tiene ese permiso.
const guardar = (page: Page) => page.locator("main").getByRole("button", { name: /^Guardar/ }).click();

async function cuentaDeAsesora(asesora: Page, nombre: string) {
  await asesora.goto("/cuentas/nueva");
  await asesora.getByLabel(/Nombre de la cuenta/).fill(nombre);
  await asesora.locator("#f-industry").selectOption({ label: "Canal Distribución" });
  await guardar(asesora);
  await expect(asesora).toHaveURL(/\/cuentas\/[0-9a-f-]{36}/);
  return asesora.url().split("/cuentas/")[1].split(/[?#]/)[0];
}

test("el asesor solicita la creación como cliente y quien coordina la aprueba con el Código SAP o la rechaza", async ({ browser }) => {
  const asesora = await (await browser.newContext({ storageState: sesion("asesora") })).newPage();
  const admin = await (await browser.newContext({ storageState: sesion("admin") })).newPage();
  const nombre = unico("Ferretería Solicitada");

  // El formulario del asesor no ofrece «Cliente» ni deja escribir el Código SAP.
  await asesora.goto("/cuentas/nueva");
  await expect(asesora.locator('#f-account_type option[value="Prospecto"]')).toHaveCount(1);
  await expect(asesora.locator('#f-account_type option[value="Cliente"]')).toHaveCount(0);
  await expect(asesora.locator("#f-sap_card_code")).toHaveCount(0);
  // El prospecto nace en la unidad Firplak; el asesor puede elegir CEFI desde aquí.
  await expect(asesora.locator("#f-business_unit")).toHaveValue("Firplak");
  await expect(asesora.locator('#f-business_unit option[value="CEFI"]')).toHaveCount(1);
  const cuenta = await cuentaDeAsesora(asesora, nombre);

  // Pide la creación como cliente, con una nota.
  const franja = asesora.getByTestId("solicitud-cliente");
  await franja.getByLabel("Nota para quien crea el cliente").fill("Ya confirmó el primer pedido");
  await franja.getByRole("button", { name: "Solicitar creación como cliente" }).click();
  await expect(franja).toContainText("Solicitud de cliente pendiente");
  await expect(franja).toContainText("Ya confirmó el primer pedido");
  await expect(franja.getByRole("button", { name: "Solicitar creación como cliente" })).toHaveCount(0);

  // A quien maneja los clientes le aparece en Aprobaciones. Sin Código SAP no se puede aprobar.
  await admin.goto("/aprobaciones");
  const lista = admin.getByRole("region", { name: "Solicitudes de creación de cliente" });
  const fila = lista.getByTestId("solicitud-de-cliente").filter({ hasText: nombre });
  await expect(fila).toContainText("Ya confirmó el primer pedido");
  await expect(fila.getByTestId("unidad-pedida")).toContainText("Firplak");
  await fila.getByRole("button", { name: "Pasar a Cliente" }).click();
  await expect(fila).toContainText("Escribe el Código SAP del cliente");
  const codigo = `CN${Date.now().toString().slice(-9)}`;
  await fila.getByLabel(/Código SAP/).fill(codigo.toLowerCase());
  await fila.getByRole("button", { name: "Pasar a Cliente" }).click();
  await expect(lista.getByTestId("solicitud-de-cliente").filter({ hasText: nombre })).toHaveCount(0);

  // La cuenta ya es Cliente, con su código; el asesor ya no ve la solicitud y recibió el aviso.
  await asesora.goto(`/cuentas/${cuenta}?tab=detalles`);
  await expect(asesora.getByTestId("solicitud-cliente")).toHaveCount(0);
  await expect(asesora.locator("main")).toContainText(codigo);
  await asesora.goto(`/cuentas/${cuenta}/editar`);
  await expect(asesora.locator("#f-account_type")).toHaveValue("Cliente");
  await expect(asesora.locator('#f-account_type option[value="Prospecto"]')).toHaveCount(0);

  // Otra cuenta, rechazada: exige el motivo, y el asesor lo ve y puede volver a pedirla.
  const otra = unico("Depósito Repetido");
  const cuenta2 = await cuentaDeAsesora(asesora, otra);
  await asesora.getByTestId("solicitud-cliente").getByRole("button", { name: "Solicitar creación como cliente" }).click();
  await expect(asesora.getByTestId("solicitud-cliente")).toContainText("Solicitud de cliente pendiente");
  await admin.goto("/aprobaciones");
  const fila2 = lista.getByTestId("solicitud-de-cliente").filter({ hasText: otra });
  await fila2.getByRole("button", { name: "Rechazar" }).click();
  await expect(fila2).toContainText("Escribe por qué no se crea el cliente");
  await fila2.getByLabel(/Comentario/).fill("Ya existe con otro nombre");
  await fila2.getByRole("button", { name: "Rechazar" }).click();
  await expect(lista.getByTestId("solicitud-de-cliente").filter({ hasText: otra })).toHaveCount(0);
  await asesora.goto(`/cuentas/${cuenta2}`);
  await expect(asesora.getByTestId("solicitud-cliente")).toContainText("La solicitud anterior no se aprobó: Ya existe con otro nombre");
  await expect(asesora.getByTestId("solicitud-cliente").getByRole("button", { name: "Solicitar creación como cliente" })).toBeVisible();

  // Pedidos: sin el permiso «Activar pedidos y enviarlos a SAP», el asesor crea el pedido pero no cambia su estado.
  // Para la prueba, la administración le da al asesor «Crear» y «Editar» en Pedidos y le quita el permiso de activar;
  // al final el perfil queda como estaba.
  const CASILLAS = ["Pedidos: Crear", "Pedidos: Editar", "Activar pedidos y enviarlos a SAP"];
  const perfil = async (valores: boolean[]) => {
    await admin.goto("/configuracion/perfiles");
    await admin.getByRole("navigation", { name: "Perfiles" }).getByRole("link", { name: /Asesor comercial/ }).click();
    await expect(admin.getByLabel(CASILLAS[2])).toBeVisible();
    const antes: boolean[] = [];
    for (const [k, nombre] of CASILLAS.entries()) {
      antes.push(await admin.getByLabel(nombre, { exact: true }).isChecked());
      await admin.getByLabel(nombre, { exact: true }).setChecked(valores[k]);
    }
    await admin.getByRole("button", { name: "Guardar cambios" }).click();
    await admin.waitForLoadState("networkidle");
    return antes;
  };
  const original = await perfil([true, true, false]);
  try {
    await asesora.goto(`/pedidos/nuevo?account=${cuenta}`);
    await asesora.locator("#f-shipping_address").fill("Calle 10 # 20-30");
    await asesora.locator("#f-delivery_city").fill("Medellín");
    await asesora.locator("#f-order_source").selectOption("Correo");
    await guardar(asesora);
    await expect(asesora).toHaveURL(/\/pedidos\/[0-9a-f-]{36}/);
    await expect(asesora.getByTestId("pedido-sin-activar")).toContainText("lo activa y lo envía a SAP quien tiene ese permiso");
    await expect(asesora.getByRole("button", { name: "Activado" })).toBeDisabled();
    // Con el permiso, el mismo pedido ya muestra su ruta de estados.
    await perfil([true, true, true]);
    await asesora.reload();
    await expect(asesora.getByTestId("pedido-sin-activar")).toHaveCount(0);
    await expect(asesora.getByRole("button", { name: "Activado" })).toBeEnabled();
  } finally {
    await perfil(original);
  }
  await asesora.context().close();
  await admin.context().close();
});

test("la administración elige quién atiende las solicitudes de cada canal", async ({ browser }) => {
  const admin = await (await browser.newContext({ storageState: sesion("admin") })).newPage();
  await admin.goto("/configuracion/clientes");
  await expect(admin.getByRole("heading", { name: "Creación de clientes" })).toBeVisible();
  const canal = admin.getByTestId("encargados-del-canal").filter({ hasText: "Canal B2C" });
  const casilla = canal.getByRole("checkbox").first();
  await casilla.check();
  await admin.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(admin.getByText("Guardado. Las solicitudes nuevas ya llegan a quien marcaste.")).toBeVisible();
  await admin.reload();
  await expect(canal.getByRole("checkbox").first()).toBeChecked();
  // Se deja como estaba: sin nadie nombrado, lo atiende cualquiera con el permiso.
  await canal.getByRole("checkbox").first().uncheck();
  await admin.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(admin.getByText("Guardado. Las solicitudes nuevas ya llegan a quien marcaste.")).toBeVisible();
  await admin.reload();
  await expect(canal.getByRole("checkbox").first()).not.toBeChecked();
  await admin.context().close();
});
