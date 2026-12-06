import { expect, test } from "@playwright/test";
import { sesion } from "./ayuda";

test.use({ storageState: sesion("admin") });

// Una palabra solo de letras que no se repite entre corridas: es la que falta en el glosario.
const letras = (n: number) => n.toString(26).replace(/\d/g, (d) => "qrstuvwxyz"[Number(d)]);

test("Producto: nombre en inglés, color y medida salen del nombre, y el glosario rehace el nombre en inglés", async ({ page }) => {
  const modelo = `zaf${letras(Date.now())}`;
  const Modelo = modelo[0].toUpperCase() + modelo.slice(1);
  const guardar = () => page.locator("main").getByRole("button", { name: /^Guardar/ }).click();
  const ficha = page.locator("main");

  // Al crear el producto solo con su nombre, la base propone los tres campos.
  await page.goto("/productos/nuevo");
  await page.getByLabel(/Nombre del producto/).fill(`LAVAMANOS ${modelo.toUpperCase()} 60X45 BRILLANTE BLANCO`);
  await page.getByLabel("Referencia").fill(`GLO-${Date.now().toString(36).toUpperCase()}`);
  await expect(page.locator("#f-name_en")).toBeVisible();
  await expect(page.locator("#f-color")).toBeVisible();
  await expect(page.locator("#f-size")).toBeVisible();
  await guardar();
  await expect(page.getByRole("heading", { level: 1, name: `Lavamanos ${Modelo} 60x45 Brillante Blanco` })).toBeVisible();
  const url = page.url().split("?")[0];
  // El modelo no está en el glosario: queda tal cual en el nombre en inglés.
  await expect(ficha).toContainText(`Sink ${Modelo} 60x45 Glossy White`);
  await expect(ficha).toContainText("Blanco");
  await expect(ficha).toContainText("60x45");

  // En Configuración → Glosario de productos el modelo sale entre las palabras sin traducir; al agregarlo, se rehace el nombre.
  await page.goto("/configuracion/glosario-productos");
  const pendiente = page.getByTestId("glosario-pendientes").getByTestId("palabra-pendiente").filter({ hasText: modelo });
  await expect(pendiente).toBeVisible();
  await pendiente.getByLabel("En inglés").fill("Sapphire");
  await pendiente.getByRole("button", { name: "Agregar" }).click();
  await expect(pendiente).toHaveCount(0);
  await expect(page.getByTestId("glosario-terminos").getByTestId("termino-del-glosario").filter({ hasText: modelo })).toBeVisible();
  await page.goto(url);
  await expect(ficha).toContainText("Sink Sapphire 60x45 Glossy White");

  // Lo que se escribe a mano se respeta, aunque cambie el nombre del producto.
  await page.goto(`${url}/editar`);
  await page.locator("#f-name_en").fill("Sapphire vessel sink");
  await page.locator("#f-color").fill("Blanco hueso");
  await page.getByLabel(/Nombre del producto/).fill(`LAVAMANOS ${modelo.toUpperCase()} 80X45 NEGRO`);
  await guardar();
  await expect(page.getByRole("heading", { level: 1, name: `Lavamanos ${Modelo} 80x45 Negro` })).toBeVisible();
  await expect(ficha).toContainText("Sapphire vessel sink");
  await expect(ficha).toContainText("Blanco hueso");
  // La medida seguía siendo la propuesta: se rehace con el nombre nuevo.
  await expect(ficha).toContainText("80x45");

  // Al quitar el término, la palabra vuelve a quedar pendiente.
  await page.goto("/configuracion/glosario-productos");
  await page.getByTestId("termino-del-glosario").filter({ hasText: modelo }).getByRole("button", { name: "Eliminar" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirmar" }).click();
  await expect(page.getByTestId("palabra-pendiente").filter({ hasText: modelo })).toBeVisible();
});
