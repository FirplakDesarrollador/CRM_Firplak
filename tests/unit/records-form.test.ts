import { describe, expect, it } from "vitest";
import type { ObjectDef } from "@/lib/objects";
import { parseAmount, parseRecordForm, splitEmails } from "@/lib/records/form";

const testDef: ObjectDef = {
  key: "accounts",
  table: "accounts",
  label: "Cuenta",
  plural: "Cuentas",
  path: "/cuentas",
  permission: "accounts",
  nameField: "name",
  select: "*",
  searchColumns: ["name"],
  defaultColumns: ["name"],
  defaultSort: { field: "name", dir: "asc" },
  highlightFields: ["name"],
  sections: [{ key: "general", label: "General" }],
  fields: [
    { name: "name", label: "Nombre", type: "text", required: true },
    { name: "annual_revenue", label: "Ingresos", type: "currency" },
    { name: "discount", label: "Descuento", type: "percent" },
    { name: "billing_emails", label: "Correos facturación", type: "email", multiple: true },
    { name: "website", label: "Sitio web", type: "url" },
    { name: "active", label: "Activa", type: "checkbox" },
    { name: "cf_nit", label: "NIT", type: "text", custom: true },
    { name: "zone", label: "Zona", type: "text", derived: { from: "account_id" }, manualFlag: "zone_manual" },
  ],
};

describe("records/form.ts — parseo de montos, correos y formularios", () => {
  it("normaliza montos en formato colombiano, estadounidense y con símbolo de moneda", () => {
    expect(parseAmount("1,250,000.50")).toBe(1250000.5);
    expect(parseAmount("1.250.000,50")).toBe(1250000.5);
    expect(parseAmount("$ 1.250.000")).toBe(1250000);
    expect(parseAmount("1250000")).toBe(1250000);
    expect(parseAmount("12,5")).toBe(12.5);
    expect(parseAmount("abc")).toBeNull();
  });

  it("divide, normaliza y deduplica múltiples correos", () => {
    expect(splitEmails("Facturas@Firplak.com; compras@cliente.co, facturas@firplak.com")).toEqual([
      "facturas@firplak.com",
      "compras@cliente.co",
    ]);
  });

  it("convierte campos estándar, personalizados y omite campos derivados salvo bandera manual", () => {
    const fd = new FormData();
    fd.set("name", "Constructora Andina");
    fd.set("annual_revenue", "$ 2.500.000");
    fd.set("discount", "15");
    fd.set("billing_emails", "a@b.co, c@d.co");
    fd.set("website", "firplak.com");
    fd.set("active", "on");
    fd.set("cf_nit", "900123456-7");
    fd.set("zone", "Antioquia");

    const parsed = parseRecordForm(testDef, fd, { previo: "ok" });
    expect(parsed.errors).toEqual({});
    expect(parsed.values).toEqual({
      name: "Constructora Andina",
      annual_revenue: 2500000,
      discount: 15,
      billing_emails: "a@b.co; c@d.co",
      website: "https://firplak.com",
      active: true,
      custom_fields: { previo: "ok", nit: "900123456-7" },
    });
    expect("zone" in parsed.values).toBe(false);

    fd.set("zone_manual", "on");
    const withManual = parseRecordForm(testDef, fd);
    expect(withManual.values.zone).toBe("Antioquia");
  });

  it("reporta errores de campos obligatorios, porcentaje fuera de rango y correo inválido", () => {
    const fd = new FormData();
    fd.set("name", "   ");
    fd.set("discount", "120");
    fd.set("annual_revenue", "-500");
    fd.set("billing_emails", "ok@firplak.com; mal-correo");

    const parsed = parseRecordForm(testDef, fd);
    expect(parsed.errors.name).toBe("Campo obligatorio");
    expect(parsed.errors.discount).toBe("Debe estar entre 0 y 100");
    expect(parsed.errors.annual_revenue).toBe("Valor no válido");
    expect(parsed.errors.billing_emails).toBe("Correo no válido");
  });
});
