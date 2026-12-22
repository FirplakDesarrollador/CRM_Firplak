import type { ObjectDef } from "./types";
import { CONSTRUCTION_CHANNEL, DISTRIBUTION_CHANNEL, INCOTERMS, PROJECT_SEGMENTS, QUOTE_STATUSES, SALE_TYPES, TRANSPORT_TYPES, VALIDITY_DAYS } from "./picklists";

export const quotes: ObjectDef = {
  key: "quotes",
  table: "quotes",
  label: "Cotización",
  plural: "Cotizaciones",
  path: "/cotizaciones",
  permission: "quotes",
  nameField: "name",
  select: [
    "*",
    "owner:profiles!quotes_owner_id_fkey(id, full_name, email)",
    "opportunity:opportunities!quotes_opportunity_id_fkey(id, name)",
    "account:accounts!quotes_account_id_fkey(id, name, industry, market)",
    "renewed_from:renewed_from_id(id, name, quote_number)",
    "split_from:split_from_id(id, name, quote_number)",
    "contact:contacts!quotes_contact_id_fkey(id, full_name)",
    "price_book:price_books!quotes_price_book_id_fkey(id, name)",
    "delivery_point:account_delivery_points!quotes_delivery_point_id_fkey(id, name)",
  ].join(", "),
  searchColumns: ["name", "quote_number"],
  defaultColumns: ["quote_number", "name", "account_id", "status", "net_total", "expiration_date", "owner_id"],
  defaultSort: { field: "created_at", dir: "desc" },
  highlightFields: ["account_id", "opportunity_id", "status", "expiration_date", "grand_total"],
  sections: [
    { key: "info", label: "Información de la cotización" },
    { key: "totals", label: "Totales" },
    { key: "terms", label: "Entrega y condiciones" },
    { key: "export", label: "Exportación" },
    { key: "custom", label: "Información adicional" },
    { key: "system", label: "Sistema" },
  ],
  fields: [
    { name: "quote_number", label: "N.º de cotización", type: "text", readOnly: true, section: "info" },
    { name: "name", label: "Nombre de la cotización", type: "text", required: true, section: "info" },
    {
      name: "account_id", label: "Cuenta", type: "lookup", lookup: "accounts", relation: "account", required: true, section: "info", lookupLeads: true,
      fillFrom: "opportunity_id", help: "Cliente o prospecto al que se factura. Debe ser la misma cuenta de la oportunidad.",
    },
    {
      name: "opportunity_id", label: "Oportunidad", type: "lookup", lookup: "opportunities", relation: "opportunity", section: "info",
      lookupFilter: "account_id", help: "Si la dejas vacía, se crea una oportunidad con el nombre de la cotización.",
    },
    { name: "contact_id", label: "Contacto", type: "lookup", lookup: "contacts", relation: "contact", section: "info", lookupFilter: "account_id" },
    { name: "price_book_id", label: "Lista de precios", type: "text", relation: "price_book", readOnly: true, formHidden: true, section: "info", sortable: false },
    { name: "status", label: "Estado", type: "select", options: QUOTE_STATUSES, required: true, section: "info" },
    {
      name: "validity_days", label: "Validez de la oferta", type: "select", options: VALIDITY_DAYS, formRequired: true, section: "info",
      optionLabels: { "15": "15 días", "30": "30 días", "60": "60 días" }, help: "Días calendario desde la fecha de la cotización.",
    },
    { name: "expiration_date", label: "Válida hasta", type: "date", readOnly: true, formHidden: true, section: "info" },
    {
      name: "sale_type", label: "Tipo de cotización", type: "select", options: SALE_TYPES, formRequired: true, section: "info", formChannel: CONSTRUCTION_CHANNEL,
      help: "Carpintería de Obra: muebles a medida que cotiza diseño; admite tipologías escritas a mano, sin producto del catálogo.",
    },
    {
      name: "project_segment", label: "Segmento de obra", type: "select", options: PROJECT_SEGMENTS, formRequired: true, section: "info",
      formChannel: CONSTRUCTION_CHANNEL, hideEmpty: true, help: "Pasa a la oportunidad y al pedido.",
    },
    { name: "split_from_id", label: "Entrega separada de", type: "lookup", lookup: "quotes", relation: "split_from", readOnly: true, formHidden: true, hideEmpty: true, section: "info" },
    { name: "renewed_from_id", label: "Renueva a", type: "lookup", lookup: "quotes", relation: "renewed_from", readOnly: true, formHidden: true, hideEmpty: true, section: "info" },
    { name: "is_synced", label: "Sincronizada con la oportunidad", type: "checkbox", readOnly: true, formHidden: true, section: "info" },
    { name: "owner_id", label: "Propietario", type: "user", relation: "owner", section: "info" },
    { name: "subtotal", label: "Subtotal", type: "currency", currencyField: "currency", readOnly: true, formHidden: true, section: "totals" },
    { name: "discount_total", label: "Descuentos", type: "currency", currencyField: "currency", readOnly: true, formHidden: true, section: "totals" },
    { name: "discount_percent", label: "Descuento (%)", type: "percent", readOnly: true, formHidden: true, section: "totals" },
    { name: "net_total", label: "Total neto", type: "currency", currencyField: "currency", readOnly: true, formHidden: true, section: "totals" },
    { name: "tax_rate", label: "IVA (%)", type: "percent", section: "totals", help: "En dólares (mercado Internacional) siempre es 0 %." },
    { name: "currency", label: "Moneda", type: "text", readOnly: true, formHidden: true, section: "totals" },
    { name: "tax", label: "IVA", type: "currency", currencyField: "currency", readOnly: true, formHidden: true, section: "totals" },
    { name: "shipping", label: "Flete", type: "currency", currencyField: "currency", section: "totals" },
    { name: "grand_total", label: "Total con IVA", type: "currency", currencyField: "currency", readOnly: true, formHidden: true, section: "totals" },
    {
      name: "delivery_point_id", label: "Entregar en", type: "text", relation: "delivery_point", section: "terms", hideEmpty: true, sortable: false,
      accountPicker: "deliveryPoints", formChannel: DISTRIBUTION_CHANNEL, formCurrency: "COP",
      help: "Tienda, sala o CEDI de la cuenta. Se crean en la cuenta, en «Tiendas y puntos de entrega».",
    },
    {
      name: "delivery_city", label: "Ciudad de entrega", type: "text", section: "terms", formRequired: true, accountDefault: "delivery_city",
      help: "Se propone la de la cuenta: cámbiala si se entrega en otra ciudad.",
    },
    {
      name: "delivery_date", label: "Entrega estimada", type: "date", section: "terms",
      help: "Cuándo se entregaría y facturaría: ubica el negocio en ese mes del pronóstico. Si el despacho va por partes, usa «Entregas parciales» en la cotización: esta es la fecha de la primera.",
    },
    { name: "billing_address", label: "Dirección de facturación", type: "text", section: "terms", readOnly: true, formHidden: true },
    { name: "end_customer_delivery", label: "Entrega a cliente final", type: "checkbox", section: "terms", formOnly: true, help: "Márcala solo si el despacho va al cliente final de nuestro distribuidor." },
    { name: "end_customer_name", label: "Cliente final", type: "text", section: "terms", hideEmpty: true, formWhen: "end_customer_delivery" },
    { name: "end_customer_tax_id", label: "NIT del cliente final", type: "text", section: "terms", hideEmpty: true, formWhen: "end_customer_delivery" },
    { name: "end_customer_address", label: "Dirección del cliente final", type: "text", section: "terms", hideEmpty: true, formWhen: "end_customer_delivery" },
    { name: "end_customer_city", label: "Ciudad del cliente final", type: "text", section: "terms", hideEmpty: true, formWhen: "end_customer_delivery" },
    // Canal Constructores: la dirección de la obra, que queda en la oportunidad. En los demás canales la cotización
    // conserva la de la cuenta o la del punto de entrega, y la dirección exacta se pide en el pedido.
    {
      name: "shipping_address", label: "Dirección de entrega", type: "text", section: "terms", hideEmpty: true, formChannel: CONSTRUCTION_CHANNEL,
      help: "Dirección de la obra. Queda guardada en la oportunidad y la llevan sus demás cotizaciones y pedidos.",
    },
    { name: "payment_terms_manual", label: "Cambiar condiciones de pago", type: "checkbox", section: "terms", formOnly: true },
    {
      name: "payment_terms", label: "Condiciones de pago", type: "text", section: "terms", derived: { from: "account_id" }, manualFlag: "payment_terms_manual",
      help: "De la cuenta. Marca «Cambiar condiciones de pago» para escribirlas a mano.",
    },
    { name: "delivery_terms", label: "Condiciones de entrega", type: "text", section: "terms" },
    // Exportación (mercado Internacional): se proponen los de la cuenta y el comercial los cambia si el negocio se acordó distinto.
    {
      name: "incoterm", label: "Incoterm", type: "select", options: INCOTERMS, section: "export", formCurrency: "USD", formRequired: true,
      accountDefault: "incoterm", hideEmpty: true, help: "Se propone el de la cuenta: cámbialo si este negocio se acordó distinto.",
    },
    {
      name: "transport_type", label: "Tipo de transporte", type: "select", options: TRANSPORT_TYPES, section: "export", formCurrency: "USD", formRequired: true,
      accountDefault: "transport_type", hideEmpty: true, help: "Se propone el de la cuenta. Los puertos, el flete y el seguro se piden en el pedido.",
    },
    { name: "description", label: "Observaciones", type: "textarea", wide: true, section: "terms", help: "Comentarios para el cliente: se imprimen en la cotización (PDF)." },
    { name: "created_at", label: "Creada", type: "datetime", readOnly: true, formHidden: true, section: "system" },
    { name: "updated_at", label: "Última modificación", type: "datetime", readOnly: true, formHidden: true, section: "system" },
  ],
};
