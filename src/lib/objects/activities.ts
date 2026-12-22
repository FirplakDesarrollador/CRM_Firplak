import type { ObjectDef } from "./types";
import { ACTIVITY_STATUSES, ACTIVITY_TYPES, CALL_RESULTS, DISTRIBUTION_CHANNEL, FOCUS_LINES, PRIORITIES } from "./picklists";

/** Lo que no aplica a una visita ya hecha: no tiene estado que elegir, prioridad, horario ni datos de llamada. */
const NOT_FOR_VISIT = { formHiddenFor: { field: "activity_type", values: ["visit"] } };
/** Campos que solo tienen sentido en algunos tipos: en los demás no salen en el formulario (y no se tocan al guardar). */
const ONLY_FOR = (...types: string[]) => ({ formHiddenFor: { field: "activity_type", values: Object.keys(ACTIVITY_TYPES).filter((type) => !types.includes(type)) } });

export const activities: ObjectDef = {
  key: "activities",
  table: "activities",
  label: "Actividad",
  plural: "Actividades",
  path: "/actividades",
  permission: "activities",
  nameField: "subject",
  select: [
    "*",
    "owner:profiles!activities_owner_id_fkey(id, full_name, email)",
    "account:accounts!activities_account_id_fkey(id, name, industry)",
    "delivery_point:account_delivery_points!activities_delivery_point_id_fkey(id, name)",
    "contact:contacts!activities_contact_id_fkey(id, full_name)",
    "opportunity:opportunities!activities_opportunity_id_fkey(id, name)",
    "lead:leads!activities_lead_id_fkey(id, full_name)",
    "case:cases!activities_case_id_fkey(id, subject)",
  ].join(", "),
  searchColumns: ["subject", "description", "location"],
  defaultColumns: ["subject", "activity_type", "status", "due_date", "account_id", "owner_id"],
  defaultSort: { field: "due_date", dir: "asc" },
  highlightFields: ["activity_type", "status", "priority", "due_date", "owner_id"],
  sections: [
    { key: "info", label: "Actividad" },
    { key: "related", label: "Relacionado con" },
    { key: "custom", label: "Información adicional" },
    { key: "description", label: "Descripción" },
    { key: "system", label: "Sistema" },
  ],
  fields: [
    { name: "subject", label: "Asunto", type: "text", required: true, section: "info" },
    {
      name: "activity_type", label: "Tipo", type: "select", required: true,
      options: Object.keys(ACTIVITY_TYPES), optionLabels: ACTIVITY_TYPES, section: "info",
    },
    {
      name: "status", label: "Estado", type: "select", required: true,
      options: Object.keys(ACTIVITY_STATUSES), optionLabels: ACTIVITY_STATUSES, section: "info", ...NOT_FOR_VISIT,
    },
    { name: "priority", label: "Prioridad", type: "select", options: Object.keys(PRIORITIES), optionLabels: PRIORITIES, section: "info", ...NOT_FOR_VISIT },
    { name: "due_date", label: "Fecha", type: "date", help: "Fecha límite de la tarea, o el día de la llamada o de la visita.", section: "info" },
    { name: "start_at", label: "Inicio", type: "datetime", section: "info", ...ONLY_FOR("call", "meeting") },
    { name: "end_at", label: "Fin", type: "datetime", section: "info", ...ONLY_FOR("call", "meeting") },
    { name: "location", label: "Lugar", type: "text", section: "info" },
    { name: "focus_lines", label: "Enfoque", type: "multiselect", options: FOCUS_LINES, help: "Para visitas y reuniones: en qué líneas se centró.", section: "info", ...ONLY_FOR("visit", "meeting") },
    { name: "call_result", label: "Resultado de la llamada", type: "select", options: CALL_RESULTS, section: "info", ...ONLY_FOR("call") },
    { name: "duration_minutes", label: "Duración (min)", type: "number", section: "info", ...NOT_FOR_VISIT },
    { name: "owner_id", label: "Asignada a", type: "user", relation: "owner", section: "info" },
    { name: "account_id", label: "Cuenta", type: "lookup", lookup: "accounts", relation: "account", section: "related" },
    {
      name: "delivery_point_id", label: "Punto de venta visitado", type: "text", relation: "delivery_point", section: "related", hideEmpty: true, sortable: false,
      accountPicker: "visitPoints", formChannel: DISTRIBUTION_CHANNEL,
      formHiddenFor: { field: "activity_type", values: Object.keys(ACTIVITY_TYPES).filter((type) => type !== "visit") },
      help: "Tienda, sala o punto de venta de la cuenta. Se crean en la cuenta, en «Tiendas y puntos de entrega».",
    },
    { name: "contact_id", label: "Contacto", type: "lookup", lookup: "contacts", relation: "contact", section: "related" },
    { name: "opportunity_id", label: "Oportunidad", type: "lookup", lookup: "opportunities", relation: "opportunity", section: "related" },
    { name: "lead_id", label: "Prospecto", type: "lookup", lookup: "leads", relation: "lead", section: "related" },
    { name: "case_id", label: "Caso", type: "lookup", lookup: "cases", relation: "case", section: "related" },
    { name: "description", label: "Descripción", type: "textarea", wide: true, section: "description" },
    { name: "completed_at", label: "Completada el", type: "datetime", readOnly: true, formHidden: true, section: "system" },
    { name: "created_at", label: "Creada", type: "datetime", readOnly: true, formHidden: true, section: "system" },
  ],
};
