import type { ObjectDef } from "./types";
import { ACCOUNT_TYPES, INCOTERMS, INDUSTRIES, LOADING_PORTS, MARKETS, PAYMENT_TERMS, RATINGS, SEGMENTS, TRANSPORT_TYPES, ZONES, BUSINESS_UNITS } from "./picklists";

export const accounts: ObjectDef = {
  key: "accounts",
  table: "accounts",
  label: "Cuenta",
  plural: "Cuentas",
  path: "/cuentas",
  permission: "accounts",
  nameField: "name",
  select:
    "*, owner:profiles!accounts_owner_id_fkey(id, full_name, email), parent:parent_account_id(id, name), price_book:price_books!accounts_price_book_id_fkey(id, name)",
  searchColumns: ["name", "account_number", "tax_id", "sap_card_code", "billing_city", "email"],
  defaultColumns: ["name", "account_type", "billing_city", "shipping_city", "phone", "owner_id"],
  defaultSort: { field: "name", dir: "asc" },
  highlightFields: ["account_type", "business_unit", "industry", "zone", "phone", "billing_city", "shipping_city", "owner_id"],
  // La ciudad depende del departamento: van juntos en lo esencial.
  phoneForm: {
    essential: ["phone", "billing_state", "billing_city"],
    groups: [
      { label: "Clasificación", fields: ["market", "segment", "zone", "business_unit", "rating"] },
      { label: "Contacto y facturación", fields: ["tax_id", "sap_card_code", "email", "einvoice_email", "website"] },
      { label: "Condiciones comerciales", fields: ["payment_terms", "billing_cutoff_day", "price_book_id", "parent_account_id", "owner_id", "annual_revenue", "employees"] },
    ],
  },
  sections: [
    { key: "info", label: "Información de la cuenta" },
    { key: "address", label: "Direcciones" },
    { key: "export", label: "Exportación" },
    { key: "custom", label: "Información adicional" },
    { key: "description", label: "Descripción" },
    { key: "system", label: "Sistema" },
  ],
  fields: [
    { name: "name", label: "Nombre de la cuenta", type: "text", required: true, section: "info" },
    { name: "account_number", label: "Número de cuenta", type: "text", readOnly: true, section: "info" },
    { name: "account_type", label: "Tipo", type: "select", options: ACCOUNT_TYPES, required: true, section: "info" },
    { name: "market", label: "Mercado", type: "select", options: MARKETS, section: "info" },
    {
      name: "industry", label: "Canal", type: "select", options: INDUSTRIES, required: true, section: "info",
      help: "Define el pipeline de sus oportunidades y la lista de precios de sus cotizaciones.",
    },
    { name: "segment", label: "Segmento", type: "select", options: SEGMENTS, section: "info" },
    {
      name: "zone", label: "Zona", type: "select", options: ZONES, section: "info",
      help: "Si la dejas vacía, el CRM la pone según el departamento y la ciudad. En clientes del exterior la zona es el país.",
    },
    {
      name: "business_unit", label: "Unidad de negocio", type: "select", options: BUSINESS_UNITS, section: "info",
      help: "Firplak o CEFI (planta de carpintería). En un prospecto la eliges tú; cuando la cuenta se enlaza con SAP, la define el centro de costos de su sucursal.",
    },
    { name: "sap_cost_center", label: "Centro de costos SAP", type: "text", readOnly: true, formHidden: true, hideEmpty: true, section: "info" },
    { name: "rating", label: "Calificación", type: "select", options: RATINGS, section: "info" },
    { name: "tax_id", label: "NIT", type: "text", section: "info" },
    {
      name: "sap_card_code", label: "Código SAP (CardCode)", type: "text", section: "info",
      help: "Código del socio de negocio en SAP Business One (p. ej. C00123). No se repite entre cuentas.",
    },
    { name: "phone", label: "Teléfono", type: "phone", section: "info" },
    { name: "email", label: "Correo", type: "email", section: "info" },
    {
      name: "einvoice_email", label: "Correo de facturación electrónica", type: "email", multiple: true, section: "info",
      help: "Donde el cliente recibe la factura electrónica. Sale impreso en cotizaciones y pedidos. Si son varios, sepáralos con punto y coma.",
    },
    { name: "website", label: "Sitio web", type: "url", section: "info" },
    { name: "annual_revenue", label: "Ingresos anuales", type: "currency", section: "info" },
    { name: "employees", label: "Empleados", type: "number", section: "info" },
    { name: "payment_terms", label: "Condiciones de pago", type: "select", options: PAYMENT_TERMS, section: "info" },
    {
      name: "billing_cutoff_day", label: "Cierre de facturación (día del mes)", type: "number", section: "info", hideEmpty: true,
      help: "Día hasta el que el cliente recibe facturas del mes. Si cierra el 25, hay que entregar a más tardar el 24. Déjalo vacío si no tiene corte.",
    },
    {
      name: "price_book_id", label: "Lista de precios propia", type: "text", relation: "price_book", choices: "clientPriceBooks",
      section: "info", sortable: false, hideEmpty: true,
      help: "Solo para clientes con productos codificados y precios propios, y del mismo mercado de la cuenta. Lo que no esté en ella se cotiza con la lista del canal y queda marcado «No codificado».",
    },
    { name: "parent_account_id", label: "Cuenta principal", type: "lookup", lookup: "accounts", relation: "parent", section: "info" },
    { name: "owner_id", label: "Propietario", type: "user", relation: "owner", section: "info" },
    { name: "billing_street", label: "Dirección de facturación", type: "text", section: "address" },
    { name: "billing_country", label: "País de facturación", type: "text", section: "address", geoRole: "country", geo: { country: "billing_country", state: "billing_state" } },
    { name: "billing_state", label: "Departamento de facturación", type: "text", section: "address", geoRole: "state", geo: { country: "billing_country", state: "billing_state" } },
    { name: "billing_city", label: "Ciudad de facturación", type: "text", section: "address", geoRole: "city", geo: { country: "billing_country", state: "billing_state" } },
    { name: "shipping_street", label: "Dirección de entrega", type: "text", section: "address" },
    { name: "shipping_country", label: "País de entrega", type: "text", section: "address", geoRole: "country", geo: { country: "shipping_country", state: "shipping_state" } },
    { name: "shipping_state", label: "Departamento de entrega", type: "text", section: "address", geoRole: "state", geo: { country: "shipping_country", state: "shipping_state" } },
    { name: "shipping_city", label: "Ciudad de entrega", type: "text", section: "address", geoRole: "city", geo: { country: "shipping_country", state: "shipping_state" } },
    // Lo acordado con un cliente del exterior: se propone en sus cotizaciones y pedidos, y allí se puede cambiar.
    { name: "incoterm", label: "Incoterm", type: "select", options: INCOTERMS, section: "export", formCurrency: "USD", hideEmpty: true, help: "Para clientes del exterior: se propone en sus cotizaciones y pedidos." },
    { name: "transport_type", label: "Tipo de transporte", type: "select", options: TRANSPORT_TYPES, section: "export", formCurrency: "USD", hideEmpty: true, help: "Para clientes del exterior: se propone en sus cotizaciones y pedidos." },
    { name: "port_of_loading", label: "Puerto de embarque", type: "select", options: LOADING_PORTS, section: "export", formCurrency: "USD", hideEmpty: true, help: "Para clientes del exterior: se propone en sus pedidos." },
    { name: "destination_port", label: "Puerto destino", type: "text", section: "export", formCurrency: "USD", hideEmpty: true, help: "Para clientes del exterior: se propone en sus pedidos." },
    { name: "description", label: "Descripción", type: "textarea", wide: true, section: "description" },
    { name: "created_at", label: "Creada", type: "datetime", readOnly: true, formHidden: true, section: "system" },
    { name: "updated_at", label: "Última modificación", type: "datetime", readOnly: true, formHidden: true, section: "system" },
  ],
};
