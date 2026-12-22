import { describe, expect, it } from "vitest";
import type { ObjectDef } from "@/lib/objects";
import { describeConditions, matchesAll, matchesCondition } from "@/lib/rules/evaluate";
import { OP_LABELS } from "@/lib/records/filters";

const mockDef: ObjectDef = {
  key: "opportunities",
  table: "opportunities",
  label: "Oportunidad",
  plural: "Oportunidades",
  path: "/oportunidades",
  permission: "opportunities",
  nameField: "name",
  select: "*",
  searchColumns: ["name"],
  defaultColumns: ["name", "amount"],
  defaultSort: { field: "name", dir: "asc" },
  highlightFields: ["amount"],
  sections: [{ key: "general", label: "General" }],
  fields: [
    { name: "name", label: "Nombre", type: "text" },
    { name: "amount", label: "Valor", type: "currency" },
    { name: "active", label: "Activa", type: "checkbox" },
    { name: "tags", label: "Etiquetas", type: "multiselect" },
    { name: "owner_id", label: "Responsable", type: "user" },
    { name: "close_date", label: "Fecha de cierre", type: "date" },
  ],
};

describe("rules/evaluate.ts — motor de evaluación de condiciones", () => {
  const row = {
    name: "Torre del Parque",
    amount: 45000000,
    active: true,
    tags: ["Constructor", "VIP"],
    owner_id: "user-1",
    close_date: "2020-01-15",
  };

  it("evalúa operadores de texto, vacíos y propietario", () => {
    expect(matchesCondition(mockDef, row, { field: "name", op: "contains", value: "parque" }, "user-1")).toBe(true);
    expect(matchesCondition(mockDef, row, { field: "name", op: "starts", value: "torre" }, "user-1")).toBe(true);
    expect(matchesCondition(mockDef, row, { field: "name", op: "not_empty", value: "" }, "user-1")).toBe(true);
    expect(matchesCondition(mockDef, row, { field: "owner_id", op: "me", value: "" }, "user-1")).toBe(true);
    expect(matchesCondition(mockDef, row, { field: "owner_id", op: "me", value: "" }, "user-2")).toBe(false);
  });

  it("evalúa operadores numéricos, booleanos, multiselect y fechas vencidas", () => {
    expect(matchesCondition(mockDef, row, { field: "amount", op: "gte", value: "45000000" }, "user-1")).toBe(true);
    expect(matchesCondition(mockDef, row, { field: "amount", op: "gt", value: "50000000" }, "user-1")).toBe(false);
    expect(matchesCondition(mockDef, row, { field: "active", op: "eq", value: "true" }, "user-1")).toBe(true);
    expect(matchesCondition(mockDef, row, { field: "tags", op: "contains", value: "VIP" }, "user-1")).toBe(true);
    expect(matchesCondition(mockDef, row, { field: "close_date", op: "overdue", value: "" }, "user-1")).toBe(true);
  });

  it("combina condiciones con matchesAll y describe reglas en español", () => {
    const conditions = [
      { field: "amount", op: "gt" as const, value: "10000000" },
      { field: "active", op: "eq" as const, value: "true" },
      { field: "owner_id", op: "me" as const, value: "" },
    ];
    expect(matchesAll(mockDef, row, conditions, "user-1")).toBe(true);
    expect(matchesAll(mockDef, row, [], "user-1")).toBe(true);
    expect(describeConditions(mockDef, conditions, OP_LABELS)).toBe(
      "Valor mayor que “10000000” y Activa es igual a “Sí” y Responsable soy yo",
    );
  });
});
