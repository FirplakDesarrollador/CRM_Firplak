import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { sesion } from "./ayuda";

// Importar clientes desde SAP: se buscan en el maestro que trae el agente, se marcan y el agente crea las cuentas con
// los datos de SAP. La sucursal de la planta CEFI (centro de costos GV-CEFI1) queda marcada como unidad CEFI.
const correrAgente = (...comando: string[]) => {
  const cfg = JSON.parse(readFileSync("test-results/agente-sap-demo.json", "utf8"));
  return execFileSync(process.execPath, ["agente-sap/agente.mjs", ...(comando.length ? comando : ["correr", "--ahora"])], {
    encoding: "utf8",
    env: { ...process.env, AGENTE_SAP_CONFIG: "test-results/agente-sap-demo.json", AGENTE_SAP_PASSWORD: cfg.demoSapPassword, AGENTE_CRM_PASSWORD: cfg.demoCrmPassword },
  });
};
async function elegirOrigen(page: Page, origen: RegExp) {
  await page.goto("/configuracion/sap");
  await page.getByRole("radio", { name: origen }).check();
  await page.getByRole("button", { name: "Guardar origen" }).click();
  await expect(page.getByText("Preferencias guardadas")).toBeVisible();
}

test.describe("clientes desde SAP", () => {
  test.use({ storageState: sesion("admin") });

  test("se buscan en SAP, se importan con sus datos y la sucursal de CEFI queda marcada", async ({ page }) => {
    try {
      await elegirOrigen(page, /Copia del agente/);
      // El maestro de clientes (con su centro de costos) llega con la sincronización del agente.
      expect(correrAgente()).toMatch(/0 errores/);

      await page.goto("/cuentas");
      await page.getByRole("link", { name: "Importar desde SAP" }).click();
      await page.getByLabel("Nombre, NIT o Código SAP").fill("jimenez demo");
      await page.getByRole("button", { name: "Buscar en SAP" }).click();
      const filas = page.getByTestId("cliente-sap");
      await expect(filas).toHaveCount(2);
      await expect(page.getByTestId("clientes-sap-resumen")).toContainText("0 ya son cuenta");
      await expect(filas.filter({ hasText: "CN900777888-02" })).toContainText("GV-CEFI1");
      await expect(filas.filter({ hasText: "CN900777888-02" }).getByText("CEFI", { exact: true })).toBeVisible();
      await expect(filas.filter({ hasText: "CN900777888-01" }).getByText("CEFI", { exact: true })).toHaveCount(0);

      // Sin marcar nada no se puede importar.
      await expect(page.getByRole("button", { name: /^Importar/ })).toBeDisabled();
      await page.getByRole("button", { name: "Marcar los que no son cuenta" }).click();
      await page.getByLabel("Traer también las personas de contacto de SAP").check();
      await page.getByRole("button", { name: /^Importar/ }).click();
      await expect(page.getByText(/Enviado al agente de SAP/)).toBeVisible();
      expect(correrAgente("atender")).toMatch(/1 solicitudes atendidas/);
      await expect(page.getByTestId("importacion-clientes-resultado")).toHaveText(
        "2 clientes leídos de SAP: 2 cuentas creadas y 0 completadas. Se agregaron 3 contactos. 1 quedó como sucursal de su cuenta principal.", { timeout: 15_000 });

      // La búsqueda ahora dice que ya son cuenta; la de CEFI abre con su etiqueta y los datos de SAP.
      await page.reload();
      await expect(page.getByTestId("clientes-sap-resumen")).toContainText("2 ya son cuenta");
      await page.getByTestId("cliente-sap").filter({ hasText: "CN900777888-02" }).getByRole("link", { name: "Ya es cuenta" }).click();
      await expect(page.getByTestId("unidad-cefi")).toBeVisible();
      await page.getByRole("tab", { name: "Detalles" }).click();
      const detalle = page.locator("main");
      await expect(detalle).toContainText("GV-CEFI1");
      await expect(detalle).toContainText("900777888-5");
      await expect(detalle).toContainText("Canal Constructores");
      await expect(detalle).toContainText("Barranquilla");
      await expect(detalle).toContainText("30 días");

      // En la lista de cuentas la unidad se elige arriba, sin armar un filtro.
      await page.goto("/cuentas?q=jimenez%20demo");
      const unidad = page.getByRole("group", { name: "Unidad de negocio" });
      await expect(unidad.getByRole("button", { name: "Todas las unidades" })).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByRole("link", { name: /Jimenez Demo/ })).toHaveCount(2);
      await unidad.getByRole("button", { name: "CEFI" }).click();
      await expect(page).toHaveURL(/unidad=CEFI/);
      await expect(page.getByRole("link", { name: /Jimenez Demo/ })).toHaveCount(1);
      await unidad.getByRole("button", { name: "Firplak" }).click();
      await expect(page.getByRole("link", { name: /Jimenez Demo/ })).toHaveCount(1);
      await unidad.getByRole("button", { name: "Todas las unidades" }).click();
      await expect(page).not.toHaveURL(/unidad=/);
      await expect(page.getByRole("link", { name: /Jimenez Demo/ })).toHaveCount(2);

      // Al elegir la cuenta en una oportunidad, la sucursal de CEFI se distingue de la de Firplak.
      const hallazgos = await page.request.get("/api/lookup?object=accounts&q=jimenez%20demo");
      const { results } = (await hallazgos.json()) as { results: { label: string; sub: string }[] };
      expect(results.map((r) => r.sub).sort()).toEqual(["CEFI · Cliente · Barranquilla · CN900777888-02", "Cliente · Barranquilla · CN900777888-01"]);
    } finally {
      await elegirOrigen(page, /Consulta en vivo/).catch(() => {});
    }
  });

  test("un asesor no ve la importación de clientes", async ({ browser }) => {
    const contexto = await browser.newContext({ storageState: sesion("asesora") });
    const pagina = await contexto.newPage();
    await pagina.goto("/cuentas");
    await expect(pagina.getByRole("link", { name: "Importar desde SAP" })).toHaveCount(0);
    await pagina.goto("/cuentas/importar-sap");
    await expect(pagina).toHaveURL(/\/cuentas(\?|$)/);
    await contexto.close();
  });
});
