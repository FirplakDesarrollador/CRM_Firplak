import type { ObjectDef } from "./types";
import { CONSTRUCTION_CHANNEL, FORECAST_CATEGORIES, LEAD_SOURCES, LOSS_REASONS, OPPORTUNITY_TYPES, PROJECT_SEGMENTS, SALE_TYPES, BUSINESS_UNITS } from "./picklists";

export const opportunities: ObjectDef = {
  key: "opportunities",
  table: "opportunities",
  label: "Oportunidad",
  plural: "Oportunidades",
  path: "/oportunidades",
  permission: "opportunities",
  nameField: "name",
  select: [
    "*",
    "owner:profiles!opportunities_owner_id_fkey(id, full_name, email)",
    "account:accounts!opportunities_account_id_fkey(id, name, industry, market)",
    "parent:parent_opportunity_id(id, name)",
    "contact:contacts!opportunities_contact_id_fkey(id, full_name)",
    "stage:pipeline_stages!opportunities_stage_id_fkey(id, name, color, category, sort_order, pipeline_id)",
    "pipeline:pipelines!opportunities_pipeline_id_fkey(id, name)",
    "campaign:campaigns!opportunities_campaign_id_fkey(id, name)",
  ].join(", "),
  searchColumns: ["name", "next_step"],
  defaultColumns: ["name", "account_id", "stage_id", "amount", "close_date", "owner_id"],
  defaultSort: { field: "close_date", dir: "asc" },
  highlightFields: ["account_id", "amount", "close_date", "probability", "owner_id"],
  phoneForm: { essential: ["account_id", "amount", "foreign_amount"] },
  sections: [
    { key: "info", label: "Información de la oportunidad" },
    { key: "forecast", label: "Pronóstico" },
    { key: "custom", label: "Información adicional" },
    { key: "description", label: "Descripción" },
    { key: "system", label: "Sistema" },
  ],
  fields: [
    { name: "name", label: "Nombre de la oportunidad", type: "text", required: true, section: "info" },
    { name: "account_id", label: "Cuenta", type: "lookup", lookup: "accounts", relation: "account", section: "info" },
    { name: "contact_id", label: "Contacto principal", type: "lookup", lookup: "contacts", relation: "contact", section: "info" },
    { name: "stage_id", label: "Etapa", type: "stage", relation: "stage", required: true, section: "info" },
    { name: "pipeline_id", label: "Pipeline", type: "text", relation: "pipeline", readOnly: true, formHidden: true, section: "info", sortable: false },
    { name: "opportunity_type", label: "Tipo", type: "select", options: OPPORTUNITY_TYPES, section: "info" },
    // Del Canal Constructores: los pone la cotización (y aquí se pueden corregir); el pedido los hereda.
    { name: "project_segment", label: "Segmento de obra", type: "select", options: PROJECT_SEGMENTS, section: "info", formChannel: CONSTRUCTION_CHANNEL, hideEmpty: true },
    { name: "sale_type", label: "Tipo de venta", type: "select", options: SALE_TYPES, section: "info", formChannel: CONSTRUCTION_CHANNEL },
    // La oportunidad es la obra: se entrega allí, no en la oficina del constructor. Sus cotizaciones y pedidos la llevan.
    {
      name: "delivery_address", label: "Dirección de la obra", type: "text", section: "info", formChannel: CONSTRUCTION_CHANNEL, hideEmpty: true,
      help: "Donde se entrega. La llevan las cotizaciones y los pedidos de esta oportunidad; si se escribe en uno de ellos, queda aquí.",
    },
    { name: "delivery_city", label: "Ciudad de la obra", type: "text", section: "info", formChannel: CONSTRUCTION_CHANNEL, hideEmpty: true },
    { name: "lead_source", label: "Origen", type: "select", options: LEAD_SOURCES, section: "info" },
    { name: "campaign_id", label: "Campaña de origen", type: "lookup", lookup: "campaigns", relation: "campaign", section: "info" },
    { name: "next_step", label: "Siguiente paso", type: "text", section: "info" },
    { name: "loss_reason", label: "Motivo de pérdida", type: "select", options: LOSS_REASONS, section: "info", hideEmpty: true, createHidden: true },
    { name: "business_unit", label: "Unidad de negocio", type: "select", options: BUSINESS_UNITS, readOnly: true, formHidden: true, section: "info", help: "La de la cuenta de la oportunidad." },
    { name: "owner_id", label: "Propietario", type: "user", relation: "owner", section: "info" },
    {
      name: "parent_opportunity_id", label: "Parte ganada de", type: "lookup", lookup: "opportunities", relation: "parent", readOnly: true, formHidden: true,
      hideEmpty: true, section: "info", help: "Oportunidad original del proyecto: esta parte se separó al aceptarse su cotización.",
    },
    // Nacional: el vendedor escribe el Valor en pesos. Internacional: escribe el Valor en USD y el Valor en
    // pesos se calcula con la TRM del día (la base lo recalcula mientras está abierta).
    { name: "amount", label: "Valor", type: "currency", formCurrency: "COP", section: "forecast", help: "Con cotizaciones, es la suma de sus partes abiertas y se actualiza solo." },
    {
      name: "foreign_amount", label: "Valor en USD", type: "currency", currencyCode: "USD", formCurrency: "USD", hideEmpty: true,
      section: "forecast", help: "Cuenta del mercado Internacional: el Valor en pesos se calcula con la TRM oficial del día.",
    },
    { name: "currency", label: "Moneda", type: "text", readOnly: true, formHidden: true, section: "forecast" },
    { name: "exchange_rate", label: "TRM", type: "number", readOnly: true, formHidden: true, hideEmpty: true, section: "forecast" },
    { name: "close_date", label: "Fecha de cierre", type: "date", required: true, section: "forecast", help: "Cuándo se espera cerrar el negocio. No es la fecha de facturación." },
    // La facturación va por la entrega: primero las fechas de las cotizaciones; sin ellas, esta.
    {
      name: "estimated_delivery_date", label: "Entrega estimada", type: "date", section: "forecast",
      help: "Cuándo se espera entregar y facturar. La usa el pronóstico de ventas mientras las cotizaciones no tengan fecha de entrega; sin ninguna de las dos, la oportunidad no suma al pronóstico.",
    },
    { name: "probability", label: "Probabilidad", type: "percent", section: "forecast", help: "Se actualiza al cambiar de etapa." },
    { name: "expected_revenue", label: "Ingreso esperado", type: "currency", readOnly: true, formHidden: true, section: "forecast" },
    {
      name: "forecast_category", label: "Categoría de pronóstico", type: "select",
      options: Object.keys(FORECAST_CATEGORIES), optionLabels: FORECAST_CATEGORIES, section: "forecast",
      // La decide la etapa (Configuración → Embudos); nadie la edita a mano.
      readOnly: true, formHidden: true, help: "La define la etapa de la oportunidad.",
    },
    { name: "is_closed", label: "Cerrada", type: "checkbox", readOnly: true, formHidden: true, section: "forecast" },
    { name: "is_won", label: "Ganada", type: "checkbox", readOnly: true, formHidden: true, section: "forecast" },
    { name: "description", label: "Descripción", type: "textarea", wide: true, section: "description" },
    { name: "closed_at", label: "Cerrada el", type: "datetime", readOnly: true, formHidden: true, section: "system" },
    { name: "created_at", label: "Creada", type: "datetime", readOnly: true, formHidden: true, section: "system" },
    { name: "updated_at", label: "Última modificación", type: "datetime", readOnly: true, formHidden: true, section: "system" },
  ],
};
