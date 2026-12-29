// Lo que «Preparar la semana» deja en el dispositivo para consultar sin señal. La forma es la que devuelve
// public.offline_snapshot() (supabase/migrations/20261206000100_offline_snapshot.sql).

export type OfflineAccount = {
  id: string;
  name: string;
  account_number: string | null;
  account_type: string | null;
  /** Canal. */
  industry: string | null;
  market: string | null;
  segment: string | null;
  tax_id: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  rating: string | null;
  payment_terms: string | null;
  /** Lista de precios propia del cliente, si tiene. */
  price_book_id: string | null;
  sap_card_code: string | null;
  owner_id: string | null;
  billing_street: string | null;
  billing_city: string | null;
  billing_state: string | null;
  billing_country: string | null;
  shipping_street: string | null;
  shipping_city: string | null;
  shipping_state: string | null;
  shipping_country: string | null;
};

/** Tienda, sala o punto de venta de una cuenta del Canal Distribución: la visita dice a cuál fue. */
export type OfflinePoint = { id: string; account_id: string; name: string; city: string; point_type: string };

export type OfflineContact = {
  id: string;
  account_id: string | null;
  full_name: string;
  title: string | null;
  email: string | null;
  phone: string | null;
  mobile: string | null;
};

export type OfflineOpportunity = {
  id: string;
  name: string;
  account_id: string | null;
  contact_id: string | null;
  amount: number | null;
  currency: string | null;
  close_date: string | null;
  next_step: string | null;
  probability: number | null;
  stage: string | null;
  stage_color: string | null;
};

export type OfflineActivity = {
  id: string;
  activity_type: string;
  subject: string;
  description: string | null;
  status: string;
  priority: string | null;
  due_date: string | null;
  start_at: string | null;
  end_at: string | null;
  location: string | null;
  account_id: string | null;
  contact_id: string | null;
  opportunity_id: string | null;
  lead_id: string | null;
  account_name: string | null;
  contact_name: string | null;
  opportunity_name: string | null;
  lead_name: string | null;
  /** Se completó o reprogramó sin señal en este dispositivo: estado de ese cambio en la bandeja de salida. */
  local_change?: OutboxStatus;
};

export type OfflineProduct = {
  id: string;
  name: string;
  product_code: string | null;
  family: string | null;
  unit: string | null;
  description: string | null;
};

export type OfflineBook = {
  id: string;
  name: string;
  market: string;
  channel: string | null;
  currency: string;
  is_client_list: boolean;
};

/** Precio compacto: [lista, producto, precio]. */
export type OfflinePrice = [string, string, number];

export type OfflineSnapshot = {
  version: number;
  generated_at: string;
  /** Día en Bogotá en que se generó (AAAA-MM-DD). */
  today: string;
  user: { id: string; name: string } | null;
  accounts: OfflineAccount[];
  contacts: OfflineContact[];
  /** No viene en copias guardadas antes de que existiera. */
  delivery_points?: OfflinePoint[];
  opportunities: OfflineOpportunity[];
  activities: OfflineActivity[];
  products: OfflineProduct[];
  price_books: OfflineBook[];
  prices: OfflinePrice[];
};

/** Resumen de la descarga: se lee sin cargar todo lo descargado. */
export type OfflineMeta = {
  userId: string;
  userName: string;
  /** Cuándo se guardó en este dispositivo (ms). */
  savedAt: number;
  locale: "es" | "en";
  /** Traducciones de valores de listas y etapas (solo en inglés). */
  labels: Record<string, string>;
  counts: { accounts: number; contacts: number; opportunities: number; activities: number; products: number };
  /** Valores de las listas del formulario «Nuevo cliente», como estaban al descargar. */
  options?: OfflineOptions;
};

export type OfflineOptions = { account_type: string[]; industry: string[]; market: string[] };

// ── Bandeja de salida: lo que se crea sin señal y espera a enviarse ─────────────────────────────────────────

/**
 * `change` no crea nada: completa o reprograma una actividad que ya está en el CRM (`values.activity_id`).
 * `minutes` es el acta de una reunión (`values.activity_id`) llevada sin señal. Mientras se escribe lleva
 * `values.draft = "true"` y no se envía; al terminarla queda con `values.finished_at` y sale al CRM.
 */
export type OutboxKind = "account" | "activity" | "quote" | "change" | "minutes";

/** El acta como la escribe el asesor: la misma forma que guarda el CRM. */
export type OfflineMinutes = {
  objective: string;
  context: string;
  in_person: boolean;
  attendees: string[];
  commitments: { description: string; due_date: string; responsible: "us" | "customer"; assignee_id: string | null; opportunity_id: string | null }[];
};
/** Pendiente de enviar, enviado al CRM o rechazado por el CRM (con el motivo). */
export type OutboxStatus = "pending" | "sent" | "rejected";

export type OutboxItem = {
  /** Lo genera el dispositivo y es el id del registro en el CRM: reenviar no duplica. */
  id: string;
  /** Quién lo creó. Solo esa persona lo ve y lo envía. */
  userId: string;
  kind: OutboxKind;
  /** Nombre del cliente, asunto de la actividad o nombre de la cotización. */
  title: string;
  /** Los campos del formulario, como texto. */
  values: Record<string, string>;
  createdAt: number;
  status: OutboxStatus;
  /** Por qué lo rechazó el CRM. */
  reason: string | null;
  errors?: { field: string; label: string; message: string }[];
  /** Clientes del CRM que podrían ser el mismo. */
  duplicates?: { id: string; label: string }[];
  sentAt: number | null;
  attempts: number;
  /** Cliente creado sin señal del que depende: se envía primero. */
  dependsOn: string | null;
  /** La persona revisó los posibles duplicados y pidió enviarlo de todas formas. */
  ignoreDuplicates?: boolean;
  /** Cotización: moneda del mercado del cliente (COP o USD). */
  currency?: string;
  /** Cotización: los productos, con el precio que vio el cliente. */
  lines?: OutboxLine[];
  /** Cotización ya enviada: su número oficial y los precios que cambiaron desde la descarga. */
  result?: OutboxQuoteResult;
  /** Acta de reunión: lo escrito. */
  minutes?: OfflineMinutes;
};

/** Una línea de una cotización hecha sin señal. El precio es el cotizado: el CRM lo respeta. */
export type OutboxLine = {
  product_id: string;
  name: string;
  code: string | null;
  unit: string | null;
  quantity: number;
  unit_price: number;
  /** Porcentaje, de 0 a 100. */
  discount: number;
  /** De dónde salió el precio: la lista del cliente, la de su canal o lo escribió la persona. */
  source: "lista" | "canal" | "manual";
  /** Nombre de la lista de precios de donde salió, si salió de una. */
  book: string | null;
};

export type OutboxQuoteResult = {
  number: string | null;
  /** Productos cuyo precio de lista ya era otro al enviar. Se cotizaron al precio que vio el cliente. */
  changed: { product_id: string; name: string; quoted: number; current: number }[];
};
