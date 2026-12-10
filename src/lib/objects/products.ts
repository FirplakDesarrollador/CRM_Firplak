import type { ObjectDef } from "./types";
import { PRODUCT_FAMILIES, PRODUCT_TOC_TYPES, PRODUCT_UNITS } from "./picklists";

/** Planta de todos los kits: sus componentes vienen de plantas distintas. */
export const KIT_PLANT = "KIT";

export const products: ObjectDef = {
  key: "products",
  table: "products",
  label: "Producto",
  plural: "Productos",
  path: "/productos",
  permission: "products",
  nameField: "name",
  hasOwner: false,
  select: "*",
  searchColumns: ["name", "name_en", "product_code", "family", "plant", "item_group", "design", "color", "size"],
  defaultColumns: ["name", "product_code", "color", "size", "toc_type", "is_kit", "family", "item_group", "design", "available_qty", "plant", "unit", "is_active"],
  defaultSort: { field: "name", dir: "asc" },
  highlightFields: ["product_code", "name_en", "color", "size", "toc_type", "family", "item_group", "plant", "design", "available_qty", "unit", "is_active"],
  sections: [
    { key: "info", label: "Información del producto" },
    { key: "custom", label: "Información adicional" },
    { key: "description", label: "Descripción" },
    { key: "system", label: "Sistema" },
  ],
  fields: [
    { name: "name", label: "Nombre del producto", type: "text", required: true, section: "info" },
    { name: "product_code", label: "Referencia", type: "text", section: "info" },
    // Nombre en inglés, color y medida: la base los propone desde el nombre (glosario de productos) cuando están vacíos.
    { name: "name_en", label: "Nombre en inglés", type: "text", section: "info",
      help: "Se arma solo desde el nombre con el glosario de productos. Si lo escribes, se respeta; si lo dejas vacío, vuelve el automático." },
    { name: "color", label: "Color", type: "text", section: "info",
      help: "Si lo dejas vacío, se toma del nombre del producto (en un kit, el del primer componente)." },
    { name: "size", label: "Medida", type: "text", section: "info",
      help: "Si la dejas vacía, se toma del nombre del producto: «48x43», «150 cm»." },
    { name: "family", label: "Familia", type: "select", options: PRODUCT_FAMILIES, section: "info" },
    // Planta y Grupo de Artículo: el administrador define sus valores en Configuración → Listas de valores, donde también
    // puede hacerlos depender de Familia. En un kit no dependen de Familia y la planta es siempre «KIT» (lo fija la base).
    { name: "plant", label: "Planta", type: "select", options: [KIT_PLANT], section: "info", dependencyOffWhen: "is_kit",
      help: "En un kit la planta siempre es KIT: se asigna sola al guardar." },
    { name: "item_group", label: "Grupo de Artículo", type: "select", options: [], section: "info", dependencyOffWhen: "is_kit" },
    // Diseño: agrupa todas las versiones de un mismo diseño (p. ej. Honolulu) para filtrar e informar. Sus valores se
    // crean en Configuración → Listas de valores, donde se ligan a la Familia y al Grupo de Artículo en que aplican.
    { name: "design", label: "Diseño del producto", type: "select", options: [], section: "info", dependencyOffWhen: "is_kit",
      help: "Agrupa las versiones de un mismo diseño. La lista sale de Configuración → Listas de valores, según la Familia y el Grupo de Artículo." },
    // Tipo TOC comercial (no el MTS/MTO de SAP): lo que el asesor puede ofrecer con entrega rápida o con tiempos largos.
    { name: "toc_type", label: "Tipo TOC", type: "select", options: PRODUCT_TOC_TYPES, section: "info",
      help: "De Línea: hay materia prima, entrega rápida y mínimos pequeños. Sobre Pedido: la materia prima se compra para el negocio, de 45 a 60 días y con mínimos de volumen." },
    { name: "unit", label: "Unidad de medida", type: "select", options: PRODUCT_UNITS, required: true, section: "info" },
    { name: "is_kit", label: "Kit", type: "checkbox", section: "info",
      help: "Un kit es una referencia de venta formada por varios componentes. Al guardarlo, agrega sus componentes en la ficha." },
    { name: "is_active", label: "Activo", type: "checkbox", section: "info" },
    // Disponible real: lo calcula la base con la copia de SAP (En inventario − Comprometido en PT-01; en un kit, los
    // kits completos que salen con sus componentes).
    { name: "available_qty", label: "Disponible PT-01", type: "number", readOnly: true, formHidden: true, section: "info",
      help: "En inventario menos comprometido en la bodega PT-01, según SAP. En un kit: kits completos que salen con sus componentes." },
    { name: "available_at", label: "Disponible actualizado", type: "datetime", readOnly: true, formHidden: true, hideEmpty: true, section: "info" },
    { name: "description", label: "Descripción", type: "textarea", wide: true, section: "description" },
    { name: "created_at", label: "Creado", type: "datetime", readOnly: true, formHidden: true, section: "system" },
    { name: "updated_at", label: "Última modificación", type: "datetime", readOnly: true, formHidden: true, section: "system" },
  ],
};
