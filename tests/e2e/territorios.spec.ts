import { expect, test, type Page } from "@playwright/test";
import { sesion, unico } from "./ayuda";

// Territorios: qué canal, mercado y zona atiende cada asesor. La zona del cliente sale de su dirección; un asesor con
// territorios crea prospectos donde sea (la solicitud de cliente avisa si queda fuera de lo suyo), y la ficha sugiere a quién le corresponde un cliente.

/** Llena y guarda el formulario de cuenta nueva. Con `abrir` en falso sigue en el formulario ya abierto (tras un rechazo). */
async function nuevaCuenta(page: Page, nombre: string, departamento: string, ciudad: string, abrir = true) {
  if (abrir) await page.goto("/cuentas/nueva");
  await page.getByLabel(/Nombre de la cuenta/).fill(nombre);
  await page.locator("#f-industry").selectOption({ label: "Canal Distribución" });
  const ciudades = page.locator("#f-billing_city");
  await expect(async () => {
    await page.locator("#f-billing_state").selectOption({ label: departamento });
    await expect(ciudades).toBeEnabled({ timeout: 1000 });
  }).toPass();
  await ciudades.selectOption({ label: ciudad });
  await page.locator("main").getByRole("button", { name: /^Guardar/ }).click();
}

test("la zona sale de la dirección, el prospecto fuera del territorio se avisa al pasar a Cliente y la ficha sugiere el responsable", async ({ browser }) => {
  const admin = await (await browser.newContext({ storageState: sesion("admin") })).newPage();
  const asesora = await (await browser.newContext({ storageState: sesion("asesora") })).newPage();

  // La administración le asigna a la asesora Distribución en Antioquia.
  await admin.goto("/configuracion/territorios");
  await admin.locator("#t-user").selectOption({ label: "Camila Asesora" });
  await admin.getByRole("checkbox", { name: "Canal Distribución" }).check();
  await admin.locator("#t-zone").selectOption({ label: "Antioquia" });
  await admin.getByRole("button", { name: "Agregar territorio" }).click();
  const porAsesor = admin.getByRole("region", { name: /Territorios por asesor/ });
  await expect(porAsesor.getByRole("listitem").filter({ hasText: "Camila Asesora" }).first()).toContainText("Canal Distribución · Antioquia");
  try {
    // Un nombre de departamento mal escrito no se acepta.
    await admin.locator("#t-user").selectOption({ label: "Camila Asesora" });
    await admin.getByRole("checkbox", { name: "Canal Constructores" }).check();
    await admin.locator("#t-zone").selectOption({ label: "Centro del País" });
    await admin.locator("#t-deps").fill("Meta, Boyaca sin tilde");
    await admin.getByRole("button", { name: "Agregar territorio" }).click();
    await expect(admin.getByText(/No reconozco estos departamentos: Boyaca sin tilde/)).toBeVisible();

    // Fuera de su zona sí puede crear el prospecto: el control de territorio no aplica a los prospectos.
    const ajena = unico("Ferretería del Tolima");
    await nuevaCuenta(asesora, ajena, "Tolima", "Ibagué");
    await expect(asesora.getByRole("heading", { level: 1 })).toContainText("Ferretería del Tolima");
    await expect(asesora.getByText(/fuera del territorio de su responsable/)).toHaveCount(0);
    // Al pedir el paso a Cliente, quien atiende la solicitud ve que está fuera del territorio de la asesora.
    await asesora.getByTestId("solicitud-cliente").getByRole("button", { name: "Solicitar creación como cliente" }).click();
    await expect(asesora.getByTestId("solicitud-cliente")).toContainText("Solicitud de cliente pendiente");
    await admin.goto("/aprobaciones");
    const pedida = admin.getByTestId("solicitud-de-cliente").filter({ hasText: ajena });
    await expect(pedida.getByTestId("fuera-de-territorio")).toContainText("Queda fuera del territorio de su propietario.");
    await pedida.getByLabel(/^Comentario/).fill("Prueba de territorios");
    await pedida.getByRole("button", { name: "Rechazar" }).click();
    await expect(admin.getByTestId("solicitud-de-cliente").filter({ hasText: ajena })).toHaveCount(0);

    // En su zona la zona queda puesta sola, y su solicitud no trae el aviso.
    const propia = unico("Ferretería de Antioquia");
    await nuevaCuenta(asesora, propia, "Antioquia", "Medellín");
    await expect(asesora.getByRole("heading", { level: 1 })).toContainText("Ferretería de Antioquia");
    await expect(asesora.locator("main").getByText("Antioquia", { exact: true }).first()).toBeVisible();
    await expect(asesora.getByText("Según los territorios, le corresponde a")).toHaveCount(0);

    // Un cliente de esa zona creado por otra persona muestra a quién le corresponde.
    await nuevaCuenta(admin, unico("Depósito de Envigado"), "Antioquia", "Envigado");
    await expect(admin.getByRole("heading", { level: 1 })).toContainText("Depósito de Envigado");
    await expect(admin.getByText("Según los territorios, le corresponde a Camila Asesora.")).toBeVisible();
    await expect(admin.getByText("Puedes trabajarlo como prospecto; al pasarlo a Cliente, la administración puede reasignarlo.")).toBeVisible();
  } finally {
    // Sin territorios para las demás pruebas.
    await admin.goto("/configuracion/territorios");
    const region = admin.getByRole("region", { name: /Territorios por asesor/ });
    await expect(region).toBeVisible();
    const filas = region.getByRole("button", { name: /^Quitar Canal/ });
    for (let quedan = await filas.count(); quedan > 0; quedan--) {
      await filas.first().click();
      await admin.getByRole("dialog").getByRole("button", { name: "Confirmar" }).click();
      await expect(filas).toHaveCount(quedan - 1);
    }
  }
  await expect(admin.getByText("Todavía no hay territorios.", { exact: false })).toBeVisible();
});

// Constructores nacionales: la oficina que factura puede estar en otra ciudad; el listado muestra las dos.
test("el listado de cuentas muestra la ciudad de facturación y la ciudad de entrega", async ({ browser }) => {
  const page = await (await browser.newContext({ storageState: sesion("admin") })).newPage();
  await page.goto("/cuentas");
  await expect(page.getByRole("columnheader", { name: "Ciudad de facturación" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Ciudad de entrega" })).toBeVisible();
});
