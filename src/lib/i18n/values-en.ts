// Etiquetas en inglés de los valores estándar de listas (src/lib/objects/picklists.ts), de las
// etapas y campos de ejemplo de la semilla. Los valores se guardan en español; esto solo
// cambia cómo se muestran. Las listas propias se traducen en Configuración.

export const VALUES_EN: Record<string, string> = {
  // Cuentas
  Nacional: "Domestic", Internacional: "International",
  "Canal Constructores": "Builders channel", "Canal Distribución": "Distribution channel", "Canal B2C": "B2C channel",
  Contado: "Cash", Anticipado: "Prepaid", "8 días": "8 days", "15 días": "15 days", "30 días": "30 days", "45 días": "45 days",
  "60 días": "60 days", "90 días": "90 days",
  Prospecto: "Prospect", Cliente: "Customer", Distribuidor: "Distributor", Partner: "Partner", Competidor: "Competitor", Otro: "Other",
  Construcción: "Construction", Inmobiliario: "Real estate", "Vivienda social": "Social housing", Hotelería: "Hospitality", Salud: "Healthcare",
  Educación: "Education", Retail: "Retail", Comercio: "Commerce", "Distribución de materiales": "Building materials distribution",
  Ferretería: "Hardware store", "Arquitectura y diseño": "Architecture and design", Gobierno: "Government",
  "Grandes cuentas": "Key accounts", Empresarial: "Enterprise", Canal: "Channel", Institucional: "Institutional", Prescriptor: "Specifier",
  Pyme: "SMB", Caliente: "Hot", Templada: "Warm", Fría: "Cold",
  "Sr.": "Mr.", "Sra.": "Ms.", "Ing.": "Eng.", "Arq.": "Arch.", "Dr.": "Dr.", "Dra.": "Dr.",
  // Orígenes
  Web: "Web", Feria: "Trade show", Evento: "Event", Referido: "Referral", Socio: "Partner referral", "Llamada entrante": "Inbound call",
  "Visita en frío": "Cold visit", Licitación: "Tender", "Redes sociales": "Social media", Showroom: "Showroom",
  // Oportunidades
  "Nuevo negocio": "New business", Ampliación: "Expansion", Renovación: "Renewal", Reposición: "Replacement", Remodelación: "Remodeling",
  Precio: "Price", "Plazo de entrega": "Lead time", "Sin presupuesto": "No budget", "Proyecto cancelado": "Project cancelled",
  "Importación directa del cliente": "Customer imported directly", "Especificación técnica": "Technical specification",
  // Llamadas
  Contactado: "Contacted", Interesado: "Interested", "Pide nueva visita": "Asked for another visit", "Sin respuesta": "No answer",
  "Buzón de voz": "Voicemail", "Número equivocado": "Wrong number", "No interesado": "Not interested",
  // Prospectos y campañas
  Nuevo: "New", Calificado: "Qualified", "No calificado": "Unqualified", Convertido: "Converted",
  "Visita showroom": "Showroom visit", Correo: "Email", Webinar: "Webinar", Publicidad: "Advertising", Referidos: "Referrals",
  Planeada: "Planned", "En curso": "In progress", Completada: "Completed", Cancelada: "Cancelled",
  Enviado: "Sent", Respondió: "Responded", Asistió: "Attended", "No asistió": "Did not attend",
  // Productos
  "Muebles de baño": "Bathroom furniture", "Lavamanos y superficies": "Washbasins and countertops", "Duchas y bañeras": "Showers and bathtubs",
  Hidromasajes: "Whirlpool tubs", Cocinas: "Kitchens", Clósets: "Closets", Accesorios: "Accessories",
  Unidad: "Unit", Juego: "Set", "Metro lineal": "Linear meter", "m²": "m²",
  // Cotizaciones y pedidos
  Borrador: "Draft", "En revisión": "In review", Aprobada: "Approved", Presentada: "Presented", Aceptada: "Accepted", Rechazada: "Rejected", Reemplazada: "Superseded",
  Activado: "Activated", "En producción": "In production", Despachado: "Shipped", Entregado: "Delivered", Cancelado: "Cancelled",
  // Casos
  "En proceso": "In progress", "En espera": "On hold", Escalado: "Escalated", Cerrado: "Closed",
  Alta: "High", Media: "Medium", Baja: "Low",
  Teléfono: "Phone", WhatsApp: "WhatsApp", Visita: "Visit",
  Garantía: "Warranty", Instalación: "Installation", Reclamo: "Complaint", "Consulta técnica": "Technical inquiry", Repuestos: "Spare parts",
  // Pipelines y etapas de ejemplo
  "Proyectos y constructoras": "Projects and builders", "Distribución y retail": "Distribution and retail",
  Prospección: "Prospecting", Calificación: "Qualification", "Cotización enviada": "Quote sent", Negociación: "Negotiation",
  Ganada: "Won", Perdida: "Lost", "Contacto inicial": "Initial contact", "Muestras y catálogo": "Samples and catalog",
  "Propuesta comercial": "Commercial proposal", "Pedido en negociación": "Order in negotiation",
  // Campos personalizados de ejemplo
  Constructora: "Construction company", "Retail / gran superficie": "Retail / big-box store", "Arquitecto / diseñador": "Architect / designer",
  "Eje Cafetero": "Coffee Region", "Bogotá y Centro": "Bogotá and Central", "Costa Atlántica": "Atlantic Coast", Suroccidente: "Southwest",
  Santanderes: "Santanderes", Exportación: "Export",
  Decisor: "Decision maker", Influenciador: "Influencer", Especificador: "Specifier", Comprador: "Buyer", Usuario: "User",
  Llamada: "Call",
  // Roles en equipos de cuenta y oportunidad
  "Gerente de cuenta": "Account manager", "Asesor comercial": "Sales rep", "Asesor de proyectos": "Project advisor",
  "Soporte técnico": "Technical support", "Gerente comercial": "Sales manager", "Ejecutivo de canal": "Channel manager",
  "Servicio al cliente": "Customer service", "Patrocinador ejecutivo": "Executive sponsor",
  "Obras Estrato Alto": "High-end projects",
  "Obras Estrato Medio": "Mid-range projects",
  "Obras Vis/Vip": "Social housing projects (VIS/VIP)",
  "Reforma de Vivienda": "Home renovation",
  "Reforma Vis/Vip": "Social housing renovation (VIS/VIP)",
  "Estándar": "Standard",
  "Carpintería de Obra": "Project joinery",
  "Compras": "Purchasing",
  "Logística": "Logistics",
  "Financiero": "Finance",
  "Gerencia": "Management",
  "Técnico / Obra": "Technical / Site",
  "Entrega en obra": "Delivery on site",
  "Entrega en bodega del cliente": "Delivery to customer warehouse",
  "Entrega en punto de venta": "Delivery to point of sale",
  "Recoge en planta": "Pickup at plant",
  "Escaleras": "Stairs",
  "Ascensor": "Elevator",
  "Montacargas": "Freight elevator",
  "Primer piso": "Ground floor",
  "Orden de compra": "Purchase order",
  "Chat o WhatsApp": "Chat or WhatsApp",
  "Cotización aceptada": "Accepted quote",
};
