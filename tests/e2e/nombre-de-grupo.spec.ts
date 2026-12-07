import { expect, test } from "@playwright/test";
import { groupName } from "../../src/lib/sap/group-name";

// El nombre con el que Indicadores muestra una cadena: lo que comparte la mayoría de sus sucursales en SAP.
test("el grupo de sucursales toma el nombre de la mayoría, aunque una se llame distinto", () => {
  // Todas empiezan igual: sale lo común.
  expect(groupName(["ALMACENES ACME S A S NORTE", "ALMACENES ACME S A S SUR", "ALMACENES ACME S A S"])).toBe("ALMACENES ACME S A S");
  // Una tienda con su nombre comercial no le cambia el nombre a la cadena (antes salía el primero de la lista).
  expect(groupName(["CERAMICAS LA ESQUINA AV CENTRAL", "MAXI S A S", "MAXI S A S  CIRCUNVALAR", "MAXI S A S ACACIAS", "MAXI S A S IBAGUE"])).toBe("MAXI S A S");
  // Sin distinguir mayúsculas, y con una o ninguna sucursal.
  expect(groupName(["Maxi s a s Acacias", "MAXI S A S IBAGUE"])).toBe("Maxi s a s");
  expect(groupName(["SOLO UNO S A S"])).toBe("SOLO UNO S A S");
  expect(groupName([])).toBe("");
  // Sin mayoría en la primera palabra queda el primer nombre, como antes.
  expect(groupName(["ALFA NORTE", "BETA SUR"])).toBe("ALFA NORTE");
  // La ciudad no entra al nombre aunque varias sucursales la compartan sin ser mayoría.
  expect(groupName(["ACME S A BOGOTA 1", "ACME S A BOGOTA 2", "ACME S A CALI", "ACME S A MEDELLIN", "ACME S A PASTO"])).toBe("ACME S A");
});
