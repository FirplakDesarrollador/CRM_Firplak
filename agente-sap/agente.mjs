#!/usr/bin/env node
// Agente de sincronización SAP Business One → Firplak CRM.
//
// Corre en un equipo DENTRO de la red de Firplak (el Service Layer no responde desde internet).
// Lee de SAP, solo lectura, la cartera, los pedidos abiertos y las facturas de los clientes vinculados
// en el CRM por su Código SAP, y el inventario de los productos activos; lo deja en las tablas sap_*
// del CRM con un usuario técnico que solo puede hacer eso. Nunca escribe en SAP.
//
// Uso:  node agente-sap/agente.mjs <correr|atender|ventas|probar|muestra|buscar|campos|monedas|destino|instalar|desinstalar|estado> [--ahora]
// Guía: agente-sap/LEEME.md
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { homedir, hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const AQUI = dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = process.env.AGENTE_SAP_CONFIG ?? join(homedir(), ".firplak-crm", "agente-sap.json");
const LLAVERO = "firplak-crm-agente-sap";
const ETIQUETA = "com.firplak.crm.agente-sap";
const REGISTRO = join(homedir(), "Library", "Logs", "Firplak CRM agente SAP.log");
// Lunes a viernes, cada dos horas dentro del horario laboral (7:00 a 17:30, hora del equipo).
const HORAS = [7, 9, 11, 13, 15, 17];

const log = (...a) => console.log(new Date().toISOString(), ...a);

function leerConfig() {
  if (!existsSync(CONFIG_PATH)) {
    throw new Error(`Falta el archivo de configuración ${CONFIG_PATH}. Copia agente-sap/config.ejemplo.json ahí y complétalo.`);
  }
  const c = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
  for (const k of ["sapUrl", "sapCompanyDb", "sapUser", "crmUrl", "crmAnonKey", "crmUser"]) {
    if (!c[k]) throw new Error(`Falta «${k}» en ${CONFIG_PATH}`);
  }
  return { ...c, sapUrl: String(c.sapUrl).replace(/\/$/, "") };
}

/** Contraseñas: del Llavero de macOS; nunca de un archivo. (Variables de entorno solo para pruebas.) */
function clave(cuenta, variable) {
  if (process.env[variable]) return process.env[variable];
  try {
    return execFileSync("/usr/bin/security", ["find-generic-password", "-s", LLAVERO, "-a", cuenta, "-w"], { encoding: "utf8" }).replace(/\n$/, "");
  } catch {
    throw new Error(`No encontré la contraseña «${cuenta}» en el Llavero (servicio ${LLAVERO}). Mira agente-sap/LEEME.md.`);
  }
}

// ---------------------------------------------------------------- SAP (Service Layer)
class Sap {
  constructor(cfg) {
    this.cfg = cfg;
    this.base = new URL(cfg.sapUrl);
    this.cookie = null;
  }

  /** Petición al Service Layer. El certificado autofirmado se acepta solo aquí, para este host. */
  pedir(method, path, body, pagina = 500) {
    const url = new URL(path.startsWith("http") ? path : `${this.cfg.sapUrl}/${path.replace(/^\//, "")}`);
    if (url.host !== this.base.host) throw new Error(`Destino inesperado: ${url.host}`);
    const lib = url.protocol === "https:" ? https : http;
    const payload = body === undefined ? null : JSON.stringify(body);
    return new Promise((ok, mal) => {
      const req = lib.request(url, {
        method,
        timeout: 60_000,
        ...(url.protocol === "https:" ? { rejectUnauthorized: this.cfg.sapCertificadoAutofirmado !== true } : {}),
        headers: {
          Prefer: `odata.maxpagesize=${pagina}`,
          ...(this.cookie ? { Cookie: this.cookie } : {}),
          ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
        },
      }, (res) => {
        let texto = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (texto += c));
        res.on("end", () => {
          let json = {};
          try { json = texto ? JSON.parse(texto) : {}; } catch { /* respuesta sin JSON */ }
          ok({ status: res.statusCode ?? 0, json, headers: res.headers });
        });
      });
      req.on("timeout", () => req.destroy(new Error("SAP no respondió a tiempo")));
      req.on("error", mal);
      if (payload) req.write(payload);
      req.end();
    });
  }

  async login() {
    const r = await this.pedir("POST", "Login", { CompanyDB: this.cfg.sapCompanyDb, UserName: this.cfg.sapUser, Password: clave("sap", "AGENTE_SAP_PASSWORD") });
    if (r.status !== 200 || !r.json.SessionId) throw new Error(r.json?.error?.message?.value ?? `SAP no aceptó el inicio de sesión (${r.status})`);
    const ruta = (r.headers["set-cookie"] ?? []).join(";").match(/ROUTEID=([^;]+)/)?.[1];
    this.cookie = `B1SESSION=${r.json.SessionId}${ruta ? `; ROUTEID=${ruta}` : ""}`;
  }

  async logout() {
    if (!this.cookie) return;
    await this.pedir("POST", "Logout").catch(() => {});
    this.cookie = null;
  }

  /** GET con una sola sesión compartida; ante un 401 vuelve a entrar y reintenta una vez. */
  async get(path, reintento = true, pagina = 500) {
    if (!this.cookie) await this.login();
    const r = await this.pedir("GET", path, undefined, pagina);
    if (r.status === 401 && reintento) {
      this.cookie = null;
      return this.get(path, false, pagina);
    }
    if (r.status === 404) return null;
    if (r.status < 200 || r.status >= 300) throw new Error(r.json?.error?.message?.value ?? `SAP respondió ${r.status}`);
    return r.json;
  }

  /** Todas las páginas de una lista. */
  async lista(path, pagina = 500) {
    const filas = [];
    let siguiente = path;
    while (siguiente) {
      const parte = await this.get(siguiente, true, pagina);
      filas.push(...(parte?.value ?? []));
      siguiente = parte?.["odata.nextLink"] ?? null;
    }
    return filas;
  }
}

const comillas = (v) => `'${String(v).replace(/'/g, "''")}'`;
const lotes = (lista, n) => Array.from({ length: Math.ceil(lista.length / n) }, (_, i) => lista.slice(i * n, i * n + n));
const q = (path, params) => `${path}?${Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`;

const SOCIO = "CardCode,CardName,FederalTaxID,Phone1,EmailAddress,CurrentAccountBalance,OpenOrdersBalance,OpenDeliveryNotesBalance,CreditLimit,Currency";
// «PaidToDate» solo existe en las facturas: SAP rechaza la consulta de pedidos si se le pide.
// «DocTotalFc» y «VatSumFc» son el total y el IVA en la moneda del documento (los clientes del exterior, en dólares).
const CAMPOS_DOC = "DocEntry,DocNum,DocDate,DocDueDate,DocTotal,DocTotalFc,VatSumFc,DocCurrency,DocumentStatus,Cancelled,NumAtCard,U_TipoPedidos,ContactPersonCode";
const MAX_DOCS = 500;
const documento = (extra = "") => ({ $select: CAMPOS_DOC + extra, $orderby: "DocDate desc", $top: "10" });
const ARTICULO = "ItemCode,ItemName,QuantityOnStock,QuantityOrderedByCustomers,QuantityOrderedFromVendors,SalesUnit,ItemPrices,ItemWarehouseInfoCollection";

const num = (v) => Number(v) || 0;
const dia = (v) => (v ? String(v).slice(0, 10) : null);

/** Posición de la línea del pedido escrita en el lote de la orden de fabricación (número entre el 1.º y el 2.º guion, menos 1). */
function posicionDeLote(lote) {
  if (!lote) return 0;
  const texto = String(lote);
  const p1 = texto.indexOf("-");
  const n = texto.split("-").length - 1 >= 2
    ? parseInt(texto.slice(p1 + 1, texto.indexOf("-", p1 + 1)), 10)
    : parseInt(texto.slice(p1 >= 0 ? p1 + 1 : 0).slice(0, 2), 10);
  return Number.isFinite(n) ? n - 1 : 0;
}

/**
 * Lo que producción ya entregó a despacho por línea de pedido, como el «Visor OV» de SAP: suma de lo
 * terminado en las órdenes de fabricación del pedido (se emparejan por artículo y posición del lote).
 */
async function terminadoPorLinea(sap, pedidos) {
  const terminado = new Map();
  for (const lote of lotes(pedidos.map((p) => p.DocNum), 20)) {
    const ofs = await sap.lista(q("ProductionOrders", {
      $select: "ItemNo,ProductionOrderStatus,CompletedQuantity,ProductionOrderOriginNumber,U_NumLote",
      $filter: lote.map((n) => `ProductionOrderOriginNumber eq ${n}`).join(" or "),
    }));
    for (const o of ofs) {
      if (o.ProductionOrderStatus === "boposCancelled") continue;
      const clave = `${o.ProductionOrderOriginNumber}|${o.ItemNo}|${posicionDeLote(o.U_NumLote)}`;
      terminado.set(clave, (terminado.get(clave) ?? 0) + num(o.CompletedQuantity));
    }
  }
  return terminado;
}

/** Líneas de un pedido: pedida, facturada, en despacho y fecha plan de despacho. */
function lineasDePedido(pedido, terminado) {
  return (pedido.DocumentLines ?? []).map((ln) => {
    const pos = ln.VisualOrder ?? ln.LineNum ?? 0;
    const pedida = num(ln.Quantity);
    const facturada = pedida - num(ln.RemainingOpenQuantity);
    const bodega = ln.WarehouseCode ?? "";
    const toc = String(ln.U_TipoTOC ?? "").toUpperCase();
    // Igual que el Visor OV: lo fabricado sale de las órdenes de fabricación; lo que no se fabrica contra pedido
    // (otras bodegas) ya está en despacho. Los artículos de compra (PTO) no se calculan aquí.
    let disponible = facturada;
    let calculado = true;
    if (bodega === "PT-02" && (toc.includes("MTO") || toc.includes("MTS"))) disponible = terminado.get(`${pedido.DocNum}|${ln.ItemCode}|${pos}`) ?? facturada;
    else if (bodega === "PT-02" && toc.includes("PTO")) calculado = false;
    else if (bodega !== "PT-02") disponible = pedida;
    return {
      Line: pos + 1, ItemCode: ln.ItemCode, ItemDescription: ln.ItemDescription, Quantity: pedida, Invoiced: facturada,
      InDispatch: calculado ? Math.max(0, disponible - facturada) : null,
      ShipDate: dia(ln.ShipDate), ClientDate: dia(ln.U_Fecha_Plan_Ent_Cli_Linea), Open: ln.LineStatus === "bost_Open", LineTotal: num(ln.LineTotal),
    };
  }).sort((a, b) => a.Line - b.Line);
}

// Las líneas de entregas y facturas se guardan solo para los documentos más recientes de cada lista: un cliente
// grande tiene cientos de facturas abiertas y la copia no debe crecer sin límite.
const MAX_DOCS_CON_LINEAS = 150;

/**
 * Líneas de una entrega o de una factura: artículo, cantidad del documento, valor unitario y total de la línea.
 * Valores sin IVA y con el descuento de la línea; el unitario es el total entre la cantidad, para que cuadren.
 */
function lineasDeDocumento(doc) {
  return (doc.DocumentLines ?? []).map((ln) => {
    const cantidad = num(ln.Quantity);
    const total = num(ln.LineTotal);
    return {
      Line: (ln.VisualOrder ?? ln.LineNum ?? 0) + 1, ItemCode: ln.ItemCode ?? "", ItemDescription: ln.ItemDescription ?? "",
      Quantity: cantidad, UnitPrice: cantidad ? Math.round((total / cantidad) * 100) / 100 : num(ln.Price), LineTotal: total,
      // En documentos en moneda extranjera: los mismos dos valores en la moneda del documento.
      ...(num(ln.RowTotalFC) ? { UnitPriceFc: cantidad ? Math.round((num(ln.RowTotalFC) / cantidad) * 100) / 100 : num(ln.Price), LineTotalFc: num(ln.RowTotalFC) } : {}),
    };
  }).sort((a, b) => a.Line - b.Line);
}
/**
 * Deja los valores en moneda extranjera solo en los documentos que la tienen (en los de pesos SAP los trae en cero) y,
 * en pedidos y entregas, agrega su saldo abierto en esa moneda: la suma de las líneas abiertas («OpenFc»).
 */
function enMonedaDelDocumento({ DocTotalFc, VatSumFc, PaidToDateFC, ...d }, lineas, conAbierto) {
  if (!num(DocTotalFc)) return d;
  const abierto = (lineas ?? []).filter((ln) => ln.LineStatus === "bost_Open").reduce((s, ln) => s + num(ln.OpenAmountFC), 0);
  return {
    ...d, DocTotalFc: num(DocTotalFc), VatSumFc: num(VatSumFc), ...(PaidToDateFC === undefined ? {} : { PaidToDateFC: num(PaidToDateFC) }),
    ...(conAbierto ? { OpenFc: Math.round(abierto * 100) / 100 } : {}),
  };
}
/** Cambia las líneas crudas de SAP por las resumidas (solo en los primeros documentos de la lista). */
const conLineas = (docs, conAbierto = false) => docs.map(({ DocumentLines, ...d }, i) => {
  const doc = enMonedaDelDocumento(d, DocumentLines, conAbierto);
  return i < MAX_DOCS_CON_LINEAS ? { ...doc, Items: lineasDeDocumento({ DocumentLines }) } : doc;
});

/**
 * Nombres de los tipos de pedido (tabla de usuario de SAP a la que apunta «U_TipoPedidos»). Se lee una vez por
 * sesión; si la tabla no se puede leer, los documentos quedan con el código.
 */
const TIPOS_DE_PEDIDO = new WeakMap();
function tiposDePedido(sap) {
  if (!TIPOS_DE_PEDIDO.has(sap)) {
    TIPOS_DE_PEDIDO.set(sap, sap.lista("U_FIR_TIPOPEDIDOS").then((filas) => new Map(filas.map((r) => [String(r.Code), String(r.Name ?? r.Code).trim()])), () => new Map()));
  }
  return TIPOS_DE_PEDIDO.get(sap);
}

/** Cartera, pedidos abiertos con sus líneas, entregas sin facturar y facturas de un cliente. Nulo si el código no existe en SAP. */
async function cliente(sap, codigo) {
  const socio = await sap.get(`BusinessPartners(${encodeURIComponent(comillas(codigo))})?$select=${SOCIO},ContactEmployees`);
  if (!socio) return null;
  const { ContactEmployees, ...partner } = socio;
  // Cada documento dice su tipo de pedido (normal, muestra, reposición…) y su persona de contacto, que en
  // constructores suele ser el nombre del proyecto.
  const tipos = await tiposDePedido(sap);
  const contactos = new Map((ContactEmployees ?? []).map((p) => [p.InternalCode, String(p.Name ?? "").trim()]));
  const etiquetar = ({ U_TipoPedidos, ContactPersonCode, ...d }) => ({
    ...d,
    OrderType: U_TipoPedidos == null || U_TipoPedidos === "" ? null : tipos.get(String(U_TipoPedidos)) ?? String(U_TipoPedidos),
    ContactPerson: contactos.get(ContactPersonCode) || null,
  });
  const c = comillas(codigo);
  const todos = { $select: `${CAMPOS_DOC},VatSum`, $orderby: "DocDate desc" };
  // Todos los pedidos abiertos, con sus líneas (cada pedido puede despacharse en varias fechas).
  const pedidos = (await sap.lista(q("Orders", { ...todos, $select: `${CAMPOS_DOC},VatSum,DocumentLines`, $filter: `CardCode eq ${c} and DocumentStatus eq 'bost_Open'` }))).slice(0, MAX_DOCS);
  const terminado = await terminadoPorLinea(sap, pedidos);
  const orders = pedidos.map(({ DocumentLines, ...p }) => {
    const Lines = lineasDePedido({ ...p, DocumentLines }, terminado);
    const pendientes = Lines.filter((l) => l.Open && l.ShipDate).map((l) => l.ShipDate).sort();
    return { ...enMonedaDelDocumento(etiquetar(p), DocumentLines, true), NextShipDate: pendientes[0] ?? null, Lines };
  });
  // Entregas hechas que todavía no se facturan.
  const deliveries = await sap.lista(q("DeliveryNotes", { ...todos, $select: `${CAMPOS_DOC},VatSum,DocumentLines`, $filter: `CardCode eq ${c} and DocumentStatus eq 'bost_Open' and Cancelled eq 'tNO'` }));
  // Todas las facturas abiertas (para que el vencido sea exacto) y las diez más recientes.
  const abiertas = await sap.lista(q("Invoices", { ...todos, $select: `${CAMPOS_DOC},VatSum,PaidToDate,PaidToDateFC,DocumentLines`, $filter: `CardCode eq ${c} and DocumentStatus eq 'bost_Open' and Cancelled eq 'tNO'` }));
  const recientes = await sap.get(q("Invoices", { $filter: `CardCode eq ${c} and Cancelled eq 'tNO'`, ...documento(",VatSum,PaidToDate,PaidToDateFC,DocumentLines") }));
  const porEntrada = new Map([...abiertas, ...(recientes?.value ?? [])].map((d) => [d.DocEntry, d]));
  const invoices = [...porEntrada.values()].sort((a, b) => String(b.DocDate).localeCompare(String(a.DocDate)));
  return { partner, orders, deliveries: conLineas(deliveries.slice(0, MAX_DOCS).map(etiquetar), true), invoices: conLineas(invoices.slice(0, MAX_DOCS).map(etiquetar)) };
}

/**
 * Todo lo que falta por facturar en la compañía, sea o no cuenta del CRM: las líneas abiertas de los pedidos de venta
 * y las entregas sin facturar. Filas: [tipo, DocEntry, línea, DocNum, CardCode, cliente, vendedor, fecha, valor sin IVA,
 * tipo de facturación del pedido («Sin POD» se factura al despachar)].
 */
async function pendientePorFacturar(sap, vendedor, segmento = (codigo) => codigo ?? "") {
  const filas = [];
  // Los pedidos traen todas sus líneas: páginas pequeñas para que SAP responda a tiempo.
  const pedidos = await sap.lista(q("Orders", { $select: "DocEntry,DocNum,CardCode,CardName,SalesPersonCode,DocDueDate,Cancelled,U_TipoFacturacion,U_Segmentacion,DocumentLines", $filter: "DocumentStatus eq 'bost_Open'", $orderby: "DocEntry" }), 100);
  for (const p of pedidos) {
    if (p.Cancelled === "tYES") continue;
    for (const ln of p.DocumentLines ?? []) {
      if (ln.LineStatus !== "bost_Open") continue;
      const pedida = num(ln.Quantity);
      // Parte de la línea que aún no se ha despachado.
      const valor = pedida > 0 ? Math.round((num(ln.LineTotal) * Math.max(0, num(ln.RemainingOpenQuantity)) / pedida) * 100) / 100 : 0;
      if (valor > 0) filas.push(["order", p.DocEntry, ln.LineNum ?? 0, String(p.DocNum), p.CardCode, p.CardName ?? "", vendedor(p), dia(ln.ShipDate) ?? dia(p.DocDueDate), valor, p.U_TipoFacturacion ?? "", segmento(p.U_Segmentacion), ln.U_Tiendas ?? ""]);
    }
  }
  const entregas = await sap.lista(q("DeliveryNotes", { $select: "DocEntry,DocNum,CardCode,CardName,SalesPersonCode,DocDate,DocTotal,VatSum,Cancelled", $filter: "DocumentStatus eq 'bost_Open' and Cancelled eq 'tNO'", $orderby: "DocEntry" }));
  for (const e of entregas) {
    const valor = Math.round((num(e.DocTotal) - num(e.VatSum)) * 100) / 100;
    if (valor > 0) filas.push(["delivery", e.DocEntry, 0, String(e.DocNum), e.CardCode, e.CardName ?? "", vendedor(e), dia(e.DocDate), valor]);
  }
  return filas;
}

/**
 * Facturas y notas crédito de SAP posteriores a la última fecha del archivo de ventas (tope: 15 días), sin IVA: lo
 * facturado hoy ya salió de los pedidos y entregas abiertos y todavía no está en el archivo. La nota crédito va con
 * su valor en positivo y tipo «credit».
 */
async function facturasRecientes(sap, vendedor, desde) {
  if (!desde) return [];
  const tope = new Date(Date.now() - 15 * 86_400_000).toISOString().slice(0, 10);
  const fecha = String(desde).slice(0, 10) > tope ? String(desde).slice(0, 10) : tope;
  const filas = [];
  for (const [entidad, tipo] of [["Invoices", "invoice"], ["CreditNotes", "credit"]]) {
    const docs = await sap.lista(q(entidad, { $select: "DocEntry,DocNum,DocDate,CardCode,CardName,SalesPersonCode,DocTotal,VatSum,DiscountPercent,Cancelled,DocumentLines", $filter: `DocDate gt '${fecha}' and Cancelled eq 'tNO'`, $orderby: "DocEntry" }), 100);
    for (const d of docs) {
      // Valor antes de impuestos y retenciones: la suma de las líneas menos el descuento del documento.
      const lineas = (d.DocumentLines ?? []).reduce((n, ln) => n + num(ln.LineTotal), 0) * (1 - num(d.DiscountPercent) / 100);
      const valor = Math.round((lineas > 0 ? lineas : num(d.DocTotal) - num(d.VatSum)) * 100) / 100;
      if (valor > 0) filas.push([tipo, d.DocEntry, 0, String(d.DocNum), d.CardCode, d.CardName ?? "", vendedor(d), dia(d.DocDate), valor, ""]);
    }
  }
  return filas;
}

/**
 * Maestro de clientes de SAP para clasificar ventas y pedidos: canal (grupo de cliente), territorio con su zona (el
 * territorio padre), subgrupo y centro de costos. Filas: [CardCode, nombre, canal, zona, territorio, código de subgrupo,
 * subgrupo, centro de costos].
 */
async function maestroDeClientes(sap) {
  const grupos = new Map((await sap.lista(q("BusinessPartnerGroups", { $select: "Code,Name" }))).map((g) => [g.Code, g.Name]));
  const territorios = new Map((await sap.lista(q("Territories", { $select: "TerritoryID,Description,Parent" }))).map((t) => [t.TerritoryID, t]));
  // Los nombres de los subgrupos viven en una tabla de usuario: se busca por su nombre; si no aparece, queda el código.
  let subgrupos = new Map(), tablaSubgrupos = "";
  try {
    const tablas = await sap.lista(q("UserTablesMD", { $select: "TableName,TableDescription" }));
    const tabla = tablas.find((t) => /subgru|subgroup/i.test(`${t.TableName} ${t.TableDescription}`));
    if (tabla) {
      tablaSubgrupos = tabla.TableName;
      subgrupos = new Map((await sap.lista(`U_${tabla.TableName}`)).map((r) => [String(r.Code), r.Name]));
    }
  } catch (e) { log("AVISO nombres de subgrupo:", e?.message ?? e); }
  const clientes = await sap.lista(q("BusinessPartners", { $select: "CardCode,CardName,GroupCode,Territory,U_SubGroupCode,U_CentrodeCtos", $filter: "CardType eq 'cCustomer'", $orderby: "CardCode" }));
  const filas = clientes.map((c) => {
    const t = territorios.get(c.Territory);
    const padre = t && t.Parent > 0 ? territorios.get(t.Parent) : null;
    const sub = c.U_SubGroupCode === null || c.U_SubGroupCode === undefined ? "" : String(c.U_SubGroupCode);
    return [c.CardCode, c.CardName ?? "", grupos.get(c.GroupCode) ?? "", (padre ?? t)?.Description ?? "", t?.Description ?? "", sub, subgrupos.get(sub) ?? sub, c.U_CentrodeCtos ?? ""];
  });
  return { filas, tablaSubgrupos, nombres: subgrupos.size };
}

/** Sube el maestro de clientes; solo al terminar quita a los que ya no vienen. */
async function subirClientes(sap, destino) {
  const { filas, tablaSubgrupos, nombres } = await maestroDeClientes(sap);
  if (!filas.length) return { clientes: 0, tablaSubgrupos, nombres };
  const lote = randomUUID();
  const partes = lotes(filas, 1000);
  for (let i = 0; i < partes.length; i++) {
    await destino.rpc("sap_agent_customers_load", { p_batch: lote, p_rows: partes[i], p_last: i === partes.length - 1 });
  }
  return { clientes: filas.length, tablaSubgrupos, nombres };
}

/** Sube el pendiente por facturar y las facturas recientes como un lote nuevo; solo al terminar reemplaza al anterior. */
async function subirPendiente(sap, destino) {
  let vendedores = new Map();
  try {
    vendedores = new Map((await sap.lista(q("SalesPersons", { $select: "SalesEmployeeCode,SalesEmployeeName" }))).map((v) => [v.SalesEmployeeCode, v.SalesEmployeeName]));
  } catch { /* sin nombres de vendedor: cuenta para el propietario de la cuenta */ }
  const vendedor = (d) => (d.SalesPersonCode > 0 ? vendedores.get(d.SalesPersonCode) ?? "" : "");
  // El pedido guarda el código del segmento; su nombre vive en una tabla de usuario que se busca por su nombre.
  let segmentos = new Map(), tablaSegmentos = "";
  try {
    const tablas = await sap.lista(q("UserTablesMD", { $select: "TableName,TableDescription" }));
    const tabla = tablas.find((t) => /segment/i.test(`${t.TableName} ${t.TableDescription}`));
    if (tabla) {
      tablaSegmentos = tabla.TableName;
      segmentos = new Map((await sap.lista(`U_${tabla.TableName}`)).map((r) => [String(r.Code), r.Name]));
    }
  } catch (e) { log("AVISO nombres de segmento:", e?.message ?? e); }
  const segmento = (codigo) => (codigo === null || codigo === undefined || codigo === "" ? "" : segmentos.get(String(codigo)) ?? String(codigo));
  const pendiente = await pendientePorFacturar(sap, vendedor, segmento);
  // Si SAP no entrega las facturas, el pendiente se sube igual.
  let facturas = [];
  try {
    facturas = await facturasRecientes(sap, vendedor, await destino.rpc("sap_agent_sales_last_date"));
  } catch (e) { log("AVISO facturas recientes:", e?.message ?? e); }
  const filas = [...pendiente, ...facturas];
  const lote = randomUUID();
  const partes = lotes(filas, 1000);
  if (partes.length === 0) partes.push([]);
  for (let i = 0; i < partes.length; i++) {
    await destino.rpc("sap_agent_backlog_load", { p_batch: lote, p_rows: partes[i], p_last: i === partes.length - 1 });
  }
  return { pendiente: pendiente.length, facturas: facturas.length, tablaSegmentos, segmentos: segmentos.size };
}

/** Inventario y precios de un lote de artículos (hasta 20 por consulta: las URL largas fallan). */
async function articulos(sap, codigos) {
  const filas = await sap.lista(q("Items", { $filter: codigos.map((c) => `ItemCode eq ${comillas(c)}`).join(" or "), $select: ARTICULO }));
  const porCodigo = new Map(filas.map((f) => [f.ItemCode, f]));
  // SAP trae todas las bodegas y listas de precios (decenas, casi todas en cero): se guardan solo las que tienen algo.
  const liviano = (f) => ({
    ...f,
    ItemPrices: (f.ItemPrices ?? []).filter((p) => p.Price > 0).map(({ PriceList, PriceListName, Price, Currency }) => ({ PriceList, PriceListName, Price, Currency })),
    ItemWarehouseInfoCollection: (f.ItemWarehouseInfoCollection ?? []).filter((w) => w.InStock || w.Committed || w.Ordered)
      .map(({ WarehouseCode, InStock, Committed, Ordered }) => ({ WarehouseCode, InStock, Committed, Ordered })),
  });
  return codigos.map((code) => ({ code, data: porCodigo.has(code) ? liviano(porCodigo.get(code)) : null }));
}

// ---------------------------------------------------------------- CRM (Supabase)
async function crm(cfg) {
  const db = createClient(cfg.crmUrl, cfg.crmAnonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await db.auth.signInWithPassword({ email: cfg.crmUser, password: clave("crm", "AGENTE_CRM_PASSWORD") });
  if (error) throw new Error(`El CRM no aceptó al usuario del agente: ${error.message}`);
  const rpc = async (fn, args) => {
    const { data, error: e } = await db.rpc(fn, args);
    if (e) throw new Error(`CRM (${fn}): ${e.message}`);
    return data;
  };
  return { rpc, salir: () => db.auth.signOut().catch(() => {}) };
}

// ---------------------------------------------------------------- Comandos
function enHorario(d = new Date()) {
  const dia = d.getDay();
  const minutos = d.getHours() * 60 + d.getMinutes();
  return dia >= 1 && dia <= 5 && minutos >= 7 * 60 - 5 && minutos <= 17 * 60 + 30;
}

async function correr({ ahora }) {
  if (!ahora && !enHorario()) {
    log("Fuera del horario (lunes a viernes, 7:00 a 17:30): no se sincroniza. Usa --ahora para forzarlo.");
    return 0;
  }
  const cfg = leerConfig();
  const sap = new Sap(cfg);
  const destino = await crm(cfg);
  const errores = [];
  const anotar = (donde, e) => { errores.push({ donde, error: String(e?.message ?? e).slice(0, 300) }); log("ERROR", donde, e?.message ?? e); };
  const corrida = await destino.rpc("sap_agent_start", { p_host: hostname() });
  let nClientes = 0, nArticulos = 0;
  try {
    const { card_codes: clientes = [], item_codes: productos = [] } = await destino.rpc("sap_agent_targets");
    log(`Corrida ${corrida}: ${clientes.length} clientes y ${productos.length} productos por leer`);
    await sap.login();

    for (const lote of lotes(clientes, 25)) {
      const filas = [];
      for (const code of lote) {
        try { filas.push({ code, data: await cliente(sap, code) }); } catch (e) { anotar(`cliente ${code}`, e); }
      }
      if (filas.length) nClientes += await destino.rpc("sap_agent_save", { p_kind: "partners", p_rows: filas });
    }
    for (const lote of lotes(productos, 20)) {
      try {
        nArticulos += await destino.rpc("sap_agent_save", { p_kind: "items", p_rows: await articulos(sap, lote) });
      } catch (e) { anotar(`artículos ${lote[0]}…`, e); }
    }
    // Ventas reales: los CSV mensuales que hayan cambiado (si la carpeta está configurada).
    try {
      const v = await subirVentas(cfg, destino);
      if (v.meses) log(`Ventas: ${v.meses} meses actualizados, ${v.filas} líneas`);
    } catch (e) { anotar("ventas", e); }
    // Pronóstico: todos los pedidos y entregas abiertos de la compañía, y las facturas posteriores al archivo de ventas.
    try {
      const p = await subirPendiente(sap, destino);
      log(`Pendiente por facturar: ${p.pendiente} líneas de pedidos y entregas abiertos`);
      log(`Facturas posteriores al archivo de ventas: ${p.facturas}`);
      log(`Segmentos de pedido: ${p.tablaSegmentos ? `tabla ${p.tablaSegmentos}, ${p.segmentos} nombres` : "sin tabla de nombres (queda el código)"}`);
    } catch (e) { anotar("pendiente por facturar", e); }
    // Maestro de clientes: canal, zona, territorio y subgrupo, para los cortes del pronóstico.
    try {
      const c = await subirClientes(sap, destino);
      log(`Maestro de clientes: ${c.clientes} clientes; subgrupos: ${c.tablaSubgrupos ? `tabla ${c.tablaSubgrupos}, ${c.nombres} nombres` : "sin tabla de nombres (queda el código)"}`);
    } catch (e) { anotar("maestro de clientes", e); }
  } catch (e) {
    anotar("corrida", e);
  } finally {
    await sap.logout();
    await destino.rpc("sap_agent_finish", { p_run: corrida, p_partners: nClientes, p_items: nArticulos, p_errors: errores.slice(0, 50) }).catch((e) => log("ERROR al cerrar la corrida", e.message));
    await destino.salir();
  }
  log(`Listo: ${nClientes} clientes y ${nArticulos} productos actualizados, ${errores.length} errores`);
  return errores.length ? 1 : 0;
}

/** Comprueba las dos conexiones sin guardar nada. */
async function probar() {
  const cfg = leerConfig();
  const sap = new Sap(cfg);
  await sap.login();
  const uno = await sap.get("BusinessPartners?$select=CardCode&$top=1");
  await sap.logout();
  log(`SAP: conexión correcta (${cfg.sapCompanyDb}, usuario ${cfg.sapUser}); lectura de clientes ${uno?.value?.length ? "correcta" : "sin filas"}`);
  const destino = await crm(cfg);
  const { card_codes: clientes, item_codes: productos } = await destino.rpc("sap_agent_targets");
  await destino.salir();
  log(`CRM: conexión correcta; ${clientes.length} clientes con Código SAP y ${productos.length} productos activos`);
  return 0;
}

/** Lee de SAP un cliente y un artículo y dice qué campos llegaron, sin guardar nada ni mostrar valores. */
async function muestra([codigo, articulo]) {
  const sap = new Sap(leerConfig());
  await sap.login();
  try {
    // Sin código: un cliente que tenga un pedido abierto, para ver también los documentos.
    const code = codigo ?? (await sap.get("Orders?$select=CardCode&$filter=DocumentStatus eq 'bost_Open'&$orderby=DocEntry desc&$top=1"))?.value?.[0]?.CardCode;
    const c = code ? await cliente(sap, code) : null;
    if (!c) log(`Cliente ${code ?? "(ninguno)"}: no existe en SAP`);
    else {
      log(`Cliente ${code}: campos ${Object.keys(c.partner).join(", ")}`);
      log(`  pedidos abiertos: ${c.orders.length}${c.orders[0] ? ` (campos ${Object.keys(c.orders[0]).join(", ")})` : ""}`);
      log(`  líneas del primer pedido: ${c.orders[0]?.Lines?.length ?? 0}${c.orders[0]?.Lines?.[0] ? ` (campos ${Object.keys(c.orders[0].Lines[0]).join(", ")})` : ""}`);
      log(`  entregas sin facturar: ${c.deliveries.length}`);
      log(`  facturas: ${c.invoices.length}${c.invoices[0] ? ` (campos ${Object.keys(c.invoices[0]).join(", ")})` : ""}`);
    }
    const item = articulo ?? (await sap.get("Items?$select=ItemCode&$filter=SalesItem eq 'tYES'&$top=1"))?.value?.[0]?.ItemCode;
    const [a] = item ? await articulos(sap, [item]) : [];
    if (!a?.data) log(`Artículo ${item ?? "(ninguno)"}: no existe en SAP`);
    else log(`Artículo ${item}: campos ${Object.keys(a.data).join(", ")} · bodegas ${a.data.ItemWarehouseInfoCollection?.length ?? 0} · listas de precios ${a.data.ItemPrices?.length ?? 0}`);
  } finally {
    await sap.logout();
  }
  return 0;
}

/**
 * Dice en qué moneda maneja SAP a un cliente: cuáles campos en moneda extranjera existen en el socio de negocio, en los
 * documentos y en sus líneas, y las cifras de su factura y su pedido más recientes en pesos y en la moneda del documento.
 * Solo lee; no guarda nada.
 */
async function monedas([codigo]) {
  if (!codigo) { log("Falta el código: node agente-sap/agente.mjs monedas <CardCode>"); return 2; }
  const sap = new Sap(leerConfig());
  await sap.login();
  try {
    const c = comillas(codigo);
    const socio = `BusinessPartners(${encodeURIComponent(c)})`;
    const existe = async (ruta, campo) => { try { const r = await sap.get(`${ruta}${ruta.includes("?") ? "&" : "?"}$select=${campo}`); const f = r?.value ? r.value[0] : r; return f ? JSON.stringify(f[campo]) : "sin filas"; } catch (e) { return `NO (${String(e.message).slice(0, 60)})`; } };
    for (const campo of ["Currency", "CurrentAccountBalance", "OpenOrdersBalance", "OpenDeliveryNotesBalance", "CreditLimit", "MaxCommitment", "CurrentAccountBalanceFC", "OpenOrdersBalanceFC", "OpenDeliveryNotesBalanceFC", "CurrentAccountBalanceSys", "OpenOrdersBalanceSys", "OpenDeliveryNotesBalanceSys"]) log(`socio.${campo}: ${await existe(socio, campo)}`);
    for (const [entidad, extra] of [["Invoices", ["PaidToDate", "PaidToDateFC", "PaidToDateSys"]], ["Orders", []], ["DeliveryNotes", []]]) {
      const ruta = q(entidad, { $filter: `CardCode eq ${c} and Cancelled eq 'tNO'`, $orderby: "DocEntry desc", $top: "1" });
      for (const campo of ["DocCurrency", "DocRate", "DocTotal", "DocTotalFc", "DocTotalSys", "VatSum", "VatSumFc", "VatSumSys", ...extra]) log(`${entidad}.${campo}: ${await existe(ruta, campo)}`);
      const doc = (await sap.get(`${ruta}&$select=DocNum,DocumentLines`))?.value?.[0];
      const ln = doc?.DocumentLines?.[0];
      if (ln) log(`${entidad} línea: ${Object.entries(ln).filter(([k]) => /FC$|Fc$|Sys|SC$|Currency|Rate|Price|Total|OpenAmount|Quantity$/.test(k)).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(" · ")}`);
    }
  } finally {
    await sap.logout();
  }
  return 0;
}

/** Busca artículos de venta en SAP como lo hace la lista para importar (código o descripción), sin guardar nada. */
async function buscar(palabras) {
  const texto = palabras.join(" ").trim();
  if (!texto) { log("Falta el texto: node agente-sap/agente.mjs buscar <código o descripción>"); return 2; }
  const sap = new Sap(leerConfig());
  await sap.login();
  try {
    const { filas, hayMas } = await articulosParaImportar(sap, { prefix: texto, sales_only: true }, 10);
    log(`«${texto}»: ${filas.length}${hayMas || filas.length === 10 ? " (los diez primeros)" : ""} artículos de venta en SAP`);
    for (const f of filas) log(`  ${f.ItemCode} · ${f.ItemName ?? ""}`);
  } finally {
    await sap.logout();
  }
  return 0;
}

// ---------------------------------------------------------------- Ventas reales (CSV mensuales)
/** Una línea de CSV en sus campos (admite comillas y comas dentro de comillas). */
/**
 * Lista los campos de usuario de los pedidos de venta (cabecera y líneas), de los clientes y de los artículos, con su
 * descripción y sus valores posibles, para ubicar un dato por su nombre en SAP (p. ej. «campos factur», «campos segment»).
 * Solo lee definiciones de campos, no documentos ni clientes.
 */
async function campos(palabras) {
  const texto = palabras.join(" ").trim().toLowerCase();
  const sap = new Sap(leerConfig());
  await sap.login();
  try {
    for (const [tabla, donde] of [["ORDR", "Pedido (cabecera)"], ["RDR1", "Pedido (líneas)"], ["OCRD", "Cliente"], ["OITM", "Artículo"]]) {
      const filas = await sap.lista(q("UserFieldsMD", { $filter: `TableName eq ${comillas(tabla)}` }));
      const vistos = filas.filter((f) => !texto || `${f.Name} ${f.Description} ${(f.ValidValuesMD ?? []).map((v) => `${v.Value} ${v.Description}`).join(" ")}`.toLowerCase().includes(texto));
      log(`${donde}: ${vistos.length} de ${filas.length} campos de usuario${texto ? ` con «${texto}»` : ""}`);
      for (const f of vistos) {
        const valores = (f.ValidValuesMD ?? []).map((v) => `${v.Value}=${v.Description}`).join(" | ");
        log(`  U_${f.Name} · ${f.Description ?? ""}${f.LinkedTable ? ` · tabla: @${f.LinkedTable}` : ""}${valores ? ` · valores: ${valores}` : ""}`);
      }
    }
  } finally {
    await sap.logout();
  }
  return 0;
}

/**
 * Centros de costos de los clientes en SAP: cuántos clientes hay en cada uno, y los nombres de los campos del socio de
 * negocio (para saber qué se puede traer a la cuenta). Solo lee; no muestra nombres ni datos de ningún cliente.
 * Con «--archivo <ruta>» guarda además, en ese archivo, el centro de costos de cada código de cliente.
 */
async function centros(args = []) {
  const sap = new Sap(leerConfig());
  await sap.login();
  try {
    const clientes = await sap.lista(q("BusinessPartners", { $select: "CardCode,U_CentrodeCtos", $filter: "CardType eq 'cCustomer'", $orderby: "CardCode" }));
    const cuenta = new Map();
    for (const c of clientes) cuenta.set(c.U_CentrodeCtos ?? "(vacío)", (cuenta.get(c.U_CentrodeCtos ?? "(vacío)") ?? 0) + 1);
    log(`Centros de costos en ${clientes.length} clientes:`);
    for (const [centro, n] of [...cuenta].sort((a, b) => b[1] - a[1])) log(`  ${centro}: ${n}`);
    // Con «--archivo <ruta>» deja en ese archivo el centro de costos de cada código (para revisar sucursales en una hoja).
    const archivo = args[args.indexOf("--archivo") + 1];
    if (args.includes("--archivo") && archivo) {
      writeFileSync(archivo, JSON.stringify(Object.fromEntries(clientes.map((c) => [c.CardCode, c.U_CentrodeCtos ?? null]))));
      log(`Centro de costos por código: ${archivo}`);
    }
    const uno = (await sap.get("BusinessPartners?$filter=CardType eq 'cCustomer'&$top=1"))?.value?.[0];
    if (uno) {
      const hijos = (k) => (Array.isArray(uno[k]) && uno[k][0] ? ` [${Object.keys(uno[k][0]).join(", ")}]` : "");
      log(`Campos del socio de negocio: ${Object.keys(uno).filter((k) => !k.startsWith("U_") || /centro|sub|zona|canal/i.test(k)).map((k) => k + (["BPAddresses", "ContactEmployees"].includes(k) ? hijos(k) : "")).join(", ")}`);
    }
  } finally {
    await sap.logout();
  }
  return 0;
}

/**
 * Muestra, para las últimas facturas (o para los números de factura que se indiquen), el destino del despacho y el
 * territorio del cliente, para saber de dónde sale el territorio de una venta. Solo lee; no muestra nombres ni valores.
 */
async function destino(numeros) {
  const sap = new Sap(leerConfig());
  await sap.login();
  try {
    const estados = new Map((await sap.lista(q("States", { $select: "Code,Country,Name" }))).map((e) => [`${e.Country}|${e.Code}`, e.Name]));
    const territorios = new Map((await sap.lista(q("Territories", { $select: "TerritoryID,Description,Parent" }))).map((t) => [t.TerritoryID, t]));
    const filtro = numeros.length ? numeros.filter((n) => /^\d+$/.test(n)).map((n) => `DocNum eq ${n}`).join(" or ") : "Cancelled eq 'tNO'";
    // Con números de factura se traen también las líneas: en algunas facturas el destino cambia de una línea a otra.
    const campos = `DocNum,DocDate,CardCode,ShipToCode,AddressExtension${numeros.length ? ",DocumentLines" : ""}`;
    const docs = (await sap.get(q("Invoices", { $select: campos, $filter: filtro, $orderby: "DocEntry desc", $top: "12" })))?.value ?? [];
    const clientes = new Map();
    for (const d of docs) {
      if (!clientes.has(d.CardCode)) clientes.set(d.CardCode, await sap.get(`BusinessPartners(${encodeURIComponent(comillas(d.CardCode))})?$select=Territory`));
      const t = territorios.get(clientes.get(d.CardCode)?.Territory);
      const padre = t && t.Parent > 0 ? territorios.get(t.Parent) : null;
      const a = d.AddressExtension ?? {};
      const depto = a.ShipToState ? `${a.ShipToState} (${estados.get(`${a.ShipToCountry}|${a.ShipToState}`) ?? "sin nombre"})` : "(vacío)";
      log(`Factura ${d.DocNum} · ${dia(d.DocDate)} · cliente ${String(d.CardCode).slice(0, 2)}… · despacho: ciudad ${a.ShipToCity ?? "(vacía)"}, depto ${depto}, país ${a.ShipToCountry ?? "(vacío)"}`
        + ` · territorio del cliente: ${t?.Description ?? "(sin territorio)"} · zona (territorio padre): ${padre?.Description ?? "(sin padre)"}`);
      // Por línea: bodega, centros de costo y los campos de usuario que parezcan un destino, agrupados.
      const grupos = new Map();
      for (const ln of d.DocumentLines ?? []) {
        const propios = Object.entries(ln).filter(([k, v]) => /^U_/.test(k) && v !== null && v !== "" && /dest|ciud|dep|suc|tiend|punto|loc|terr|zon|obra|proy|sede/i.test(k)).map(([k, v]) => `${k}=${v}`);
        const clave = [`bodega ${ln.WarehouseCode ?? "-"}`, `centros ${[ln.CostingCode, ln.CostingCode2, ln.CostingCode3, ln.CostingCode4, ln.CostingCode5].map((c) => c || "-").join("/")}`, ...propios].join(" · ");
        grupos.set(clave, (grupos.get(clave) ?? 0) + 1);
      }
      for (const [clave, n] of [...grupos].slice(0, 30)) log(`    ${n} líneas · ${clave}`);
      if (grupos.size > 30) log(`    … y ${grupos.size - 30} combinaciones más`);
    }
    if (!docs.length) log("No se encontraron facturas.");
  } finally {
    await sap.logout();
  }
  return 0;
}

function camposCsv(linea) {
  const campos = [];
  let actual = "", entreComillas = false;
  for (let i = 0; i < linea.length; i++) {
    const c = linea[i];
    if (entreComillas) {
      if (c === '"' && linea[i + 1] === '"') { actual += '"'; i++; }
      else if (c === '"') entreComillas = false;
      else actual += c;
    } else if (c === '"') entreComillas = true;
    else if (c === ",") { campos.push(actual); actual = ""; }
    else actual += c;
  }
  campos.push(actual);
  return campos;
}

/**
 * Lectura con límite de tiempo. Cuando macOS no le ha dado permiso al programa para leer una carpeta
 * (por ejemplo, OneDrive desde una tarea programada), la lectura no falla: se queda esperando para
 * siempre. Con el límite, la corrida termina y deja el motivo escrito.
 */
let lecturaColgada = false;
function conLimite(promesa, ms, queEs) {
  let reloj;
  const limite = new Promise((_, mal) => {
    reloj = setTimeout(() => { lecturaColgada = true; mal(new Error(`macOS no dejó leer ${queEs} (sin respuesta en ${ms / 1000} s). Dale permiso a «node» en Ajustes del Sistema → Privacidad y seguridad → Archivos y carpetas (o Acceso total al disco).`)); }, ms);
  });
  return Promise.race([promesa, limite]).finally(() => clearTimeout(reloj));
}

const COLUMNAS_VENTAS = ["Fecha", "# Factura", "TipoVentas", "Zona", "Territorio", "Grupo de Cliente", "Vendedor Senior", "Código Cliente", "Nombre cliente", "Valor Total"];
// Desde nov-2026 el archivo trae además estas columnas al final; un archivo anterior, sin ellas, se carga igual.
const COLUMNAS_VENTAS_EXTRA = ["Subgrupo de Cliente", "Segmento del cliente", "FAMILIA", "Grupo de Artículo", "Código Punto de Venta"];

/**
 * Sube al CRM las ventas netas de los CSV mensuales («Ventas SAP AAAA-MM.csv», generados por el script
 * de ventas). Solo el año en curso y el anterior, y solo los meses cuyo archivo cambió desde la última vez.
 */
async function subirVentas(cfg, destino) {
  if (!cfg.ventasCsvDir) return { meses: 0, filas: 0, omitido: true };
  const desde = new Date().getFullYear() - 1;
  const archivos = (await conLimite(readdir(cfg.ventasCsvDir), 20_000, "la carpeta de ventas")).map((f) => ({ f, m: f.match(/^Ventas SAP (\d{4})-(\d{2})\.csv$/) }))
    .filter((x) => x.m && Number(x.m[1]) >= desde).sort((a, b) => a.f.localeCompare(b.f));
  const cargados = await destino.rpc("sap_agent_sales_months");
  let meses = 0, filas = 0, omitidos = 0;
  for (const { f, m } of archivos) {
    const texto = (await conLimite(readFile(join(cfg.ventasCsvDir, f), "utf8"), 30_000, `el archivo ${f}`)).replace(/^\uFEFF/, "");
    const hash = createHash("sha1").update(texto).digest("hex");
    const mes = `${m[1]}-${m[2]}`;
    if (cargados[mes] === hash) continue;
    const lineas = texto.split(/\r?\n/).filter((l) => l.trim() !== "");
    const encabezado = camposCsv(lineas[0] ?? "");
    const pos = COLUMNAS_VENTAS.map((c) => encabezado.indexOf(c));
    if (pos.some((i) => i < 0)) throw new Error(`${f}: faltan columnas (${COLUMNAS_VENTAS.filter((_, i) => pos[i] < 0).join(", ")})`);
    const extra = COLUMNAS_VENTAS_EXTRA.map((c) => encabezado.indexOf(c));
    // Un archivo sin las columnas nuevas (generado con una versión vieja del script de ventas) no se sube: reemplazaría
    // el mes y borraría su familia, subgrupo y segmento. Se avisa y el mes queda como estaba.
    if (extra.some((i) => i < 0)) {
      log(`AVISO ventas ${mes}: ${f} no trae ${COLUMNAS_VENTAS_EXTRA.filter((_, i) => extra[i] < 0).join(", ")}. No se sube, para no borrar esos datos del mes. Regenéralo con «python3 sap_ventas.py csv ${mes}».`);
      omitidos++;
      continue;
    }
    const datos = lineas.slice(1).map(camposCsv).map((c) => [
      ...pos.map((i, n) => (n === 9 ? Number(c[i]) || 0 : (c[i] ?? "").trim())),
      ...extra.map((i) => (i < 0 ? "" : (c[i] ?? "").trim())),
    ]);
    const partes = lotes(datos, 1000);
    if (partes.length === 0) partes.push([]);
    for (let i = 0; i < partes.length; i++) {
      filas += await destino.rpc("sap_agent_sales_load", { p_month: `${mes}-01`, p_hash: hash, p_rows: partes[i], p_first: i === 0, p_last: i === partes.length - 1 });
    }
    meses++;
    log(`Ventas ${mes}: ${datos.length} líneas`);
  }
  return { meses, filas, omitidos };
}

/** Sube ahora las ventas de los CSV (también corre al final de cada sincronización). */
async function ventas() {
  const cfg = leerConfig();
  if (!cfg.ventasCsvDir) throw new Error(`Falta «ventasCsvDir» en ${CONFIG_PATH}: la carpeta de los CSV mensuales de ventas.`);
  const destino = await crm(cfg);
  try {
    const r = await subirVentas(cfg, destino);
    log(r.meses ? `Ventas: ${r.meses} meses actualizados, ${r.filas} líneas` : "Ventas: sin cambios");
  } finally {
    await destino.salir();
  }
  return 0;
}

// ---------------------------------------------------------------- Solicitudes a demanda
const CAMPO_SAP = /^[A-Za-z][A-Za-z0-9_]{0,49}$/;
const MAX_IMPORTAR = 5000;
/** Tope de la lista para elegir y de los artículos elegidos en una importación. */
const MAX_ELEGIDOS = 1000;

/** Valor de SAP convertido al tipo del campo personalizado del CRM. */
function convertir(valor, tipo) {
  if (valor === null || valor === undefined || valor === "") return null;
  if (["number", "currency", "percent"].includes(tipo)) return Number.isFinite(Number(valor)) ? Number(valor) : null;
  if (tipo === "checkbox") return valor === true || valor === "tYES" || valor === "Y" || valor === 1;
  return String(valor);
}

/** Artículos de SAP según el filtro de la solicitud (texto buscado, solo de venta) con los campos mapeados.
 * El texto busca códigos que empiezan por él o descripciones que lo contienen. */
async function articulosParaImportar(sap, params, limite) {
  const mapeos = (params.mappings ?? []).filter((m) => m?.field && CAMPO_SAP.test(m.sap_field ?? ""));
  const filtros = [
    params.sales_only ? "SalesItem eq 'tYES'" : null,
    String(params.prefix ?? "").trim() ? `(startswith(ItemCode,${comillas(String(params.prefix).trim())}) or substringof(${comillas(String(params.prefix).trim())},ItemName))` : null,
  ].filter(Boolean);
  const consulta = {
    $select: [...new Set(["ItemCode", "ItemName", "ItemsGroupCode", "TreeType", ...mapeos.map((m) => m.sap_field)])].join(","),
    ...(filtros.length ? { $filter: filtros.join(" and ") } : {}),
    $orderby: "ItemCode",
    ...(limite < 50 ? { $top: String(limite) } : {}),
  };
  const filas = [];
  // Con una lista de códigos (los que la persona eligió) se leen esos, en lotes; si no, todo el filtro.
  const codigos = Array.isArray(params.codes) ? [...new Set(params.codes.map(String))].slice(0, MAX_ELEGIDOS) : null;
  if (codigos) {
    for (const lote of lotes(codigos, 20)) {
      filas.push(...await sap.lista(q("Items", { $select: consulta.$select, $filter: lote.map((c) => `ItemCode eq ${comillas(c)}`).join(" or ") })));
    }
    return { filas, mapeos, hayMas: false };
  }
  let siguiente = q("Items", consulta);
  while (siguiente && filas.length <= limite) {
    const pagina = await sap.get(siguiente);
    filas.push(...(pagina?.value ?? []));
    siguiente = pagina?.["odata.nextLink"] ?? null;
  }
  return { filas: filas.slice(0, limite), mapeos, hayMas: filas.length > limite || Boolean(siguiente) };
}

/** Nombre de cada grupo de artículos de SAP, por su número. */
async function gruposDeArticulos(sap) {
  const grupos = await sap.lista(q("ItemGroups", { $select: "Number,GroupName" }));
  return new Map(grupos.map((g) => [g.Number, String(g.GroupName ?? "").trim()]));
}
const COLUMNA_GRUPO = "Grupo de artículo";
const esKit = (articulo) => articulo.TreeType === "iSalesTree";

/**
 * Componentes de los kits (listas de materiales de venta de SAP), con su cantidad, nombre y grupo.
 * Devuelve por cada kit [{ ItemCode, ItemName, Quantity, group }]. Un componente que a su vez es kit
 * se marca (`kit: true`): el CRM no admite un kit dentro de otro.
 */
async function componentesDeKits(sap, kits, grupos) {
  const porKit = new Map();
  for (const lote of lotes(kits, 20)) {
    const arboles = await sap.lista(q("ProductTrees", { $select: "TreeCode,ProductTreeLines", $filter: lote.map((c) => `TreeCode eq ${comillas(c)}`).join(" or ") }));
    for (const a of arboles) {
      porKit.set(a.TreeCode, (a.ProductTreeLines ?? []).filter((l) => l.ItemCode && (l.ItemType ?? "pit_Item") === "pit_Item" && num(l.Quantity) > 0)
        .map((l) => ({ ItemCode: l.ItemCode, ItemName: l.ItemName ?? null, Quantity: num(l.Quantity) })));
    }
  }
  const codigos = [...new Set([...porKit.values()].flat().map((c) => c.ItemCode))];
  const detalle = new Map();
  for (const lote of lotes(codigos, 20)) {
    for (const it of await sap.lista(q("Items", { $select: "ItemCode,ItemName,ItemsGroupCode,TreeType", $filter: lote.map((c) => `ItemCode eq ${comillas(c)}`).join(" or ") }))) detalle.set(it.ItemCode, it);
  }
  for (const componentes of porKit.values()) {
    for (const c of componentes) {
      const it = detalle.get(c.ItemCode);
      c.ItemName = it?.ItemName ?? c.ItemName ?? c.ItemCode;
      c.group = (it && grupos?.get(it.ItemsGroupCode)) || null;
      if (it && esKit(it)) c.kit = true;
    }
  }
  return porKit;
}

async function atenderUna(sap, destino, solicitud) {
  const { kind, params = {} } = solicitud;
  if (kind === "product_preview") {
    // La lista completa del filtro (hasta el tope), para que la persona elija qué importar.
    const { filas, mapeos, hayMas } = await articulosParaImportar(sap, params, Math.min(Number(params.limit) || 10, MAX_ELEGIDOS));
    const grupos = await gruposDeArticulos(sap);
    const columns = ["ItemCode", "ItemName", COLUMNA_GRUPO, ...mapeos.map((m) => m.sap_field)];
    // Los kits traen sus componentes, para que la persona los vea y les ponga planta antes de importar.
    const componentes = await componentesDeKits(sap, filas.filter(esKit).map((f) => f.ItemCode), grupos);
    return {
      columns, truncated: hayMas,
      rows: filas.map((f) => ({
        ...Object.fromEntries(columns.map((c) => [c, c === COLUMNA_GRUPO ? grupos.get(f.ItemsGroupCode) || null : f[c] ?? null])),
        ...(esKit(f) ? { kit: true, components: componentes.get(f.ItemCode) ?? [] } : {}),
      })),
    };
  }
  if (kind === "product_import") {
    const { filas, mapeos } = await articulosParaImportar(sap, params, MAX_IMPORTAR);
    // El Grupo de Artículo viene de SAP (si se pidió); la Familia y la Planta las eligió la persona en el CRM.
    const grupos = params.with_group ? await gruposDeArticulos(sap) : null;
    const plantas = params.plants && typeof params.plants === "object" ? params.plants : {};
    const fila = (codigo, nombre, grupo, extra = {}) => ({ code: codigo, name: nombre ?? "", item_group: grupo || null, plant: plantas[codigo] ?? null, custom: {}, ...extra });
    // Los kits entran con sus componentes: los que no se eligieron en la lista se agregan aquí.
    const kits = await componentesDeKits(sap, filas.filter(esKit).map((f) => f.ItemCode), grupos);
    const elegidos = new Set(filas.map((f) => f.ItemCode));
    const sueltos = new Map();
    for (const componentes of kits.values()) {
      for (const c of componentes) if (!c.kit && !elegidos.has(c.ItemCode)) sueltos.set(c.ItemCode, fila(c.ItemCode, c.ItemName, c.group));
    }
    const propias = filas.map((f) => fila(f.ItemCode, f.ItemName, grupos?.get(f.ItemsGroupCode), {
      custom: Object.fromEntries(mapeos.map((m) => [m.field, convertir(f[m.sap_field], m.type)])),
      ...(esKit(f) ? { is_kit: true, components: (kits.get(f.ItemCode) ?? []).filter((c) => !c.kit).map((c) => ({ code: c.ItemCode, quantity: c.Quantity })) } : {}),
    }));
    // Primero los componentes y los artículos sueltos; los kits al final, cuando sus componentes ya existen.
    const todas = [...sueltos.values(), ...propias.filter((r) => !r.is_kit), ...propias.filter((r) => r.is_kit)];
    let created = 0, updated = 0, groups_created = 0, kits_linked = 0;
    const errors = [];
    for (const lote of lotes(todas, 200)) {
      try {
        const r = await destino.rpc("sap_agent_import_products", { p_rows: lote, p_family: params.family ?? null, p_plant: params.plant ?? null });
        created += r.created; updated += r.updated; groups_created += r.groups_created ?? 0; kits_linked += r.kits ?? 0;
      } catch (e) { errors.push(`${lote[0].code}…: ${String(e.message).replace(/^CRM \(sap_agent_import_products\): /, "").slice(0, 200)}`); }
    }
    return { total: todas.length, created, updated, groups_created, kits: kits_linked, components: sueltos.size, errors: errors.slice(0, 10) };
  }
  if (kind === "customer_import") {
    const codigos = [...new Set((Array.isArray(params.codes) ? params.codes : []).map((c) => String(c).trim()).filter(Boolean))].slice(0, MAX_CLIENTES);
    const filas = await clientesParaImportar(sap, codigos);
    let created = 0, updated = 0, contacts = 0, linked = 0;
    const errors = codigos.filter((c) => !filas.some((f) => f.code === c)).map((c) => `${c}: no existe en SAP`);
    for (const lote of lotes(filas, 100)) {
      try {
        const r = await destino.rpc("sap_agent_import_customers", { p_rows: lote, p_request: solicitud.id, p_options: { with_contacts: Boolean(params.with_contacts) } });
        created += r.created; updated += r.updated; contacts += r.contacts ?? 0; linked += r.linked ?? 0;
        errors.push(...(r.errors ?? []));
      } catch (e) { errors.push(`${lote[0].code}…: ${String(e.message).replace(/^CRM \(sap_agent_import_customers\): /, "").slice(0, 200)}`); }
    }
    return { total: filas.length, created, updated, contacts, linked, errors: errors.slice(0, 10) };
  }
  throw new Error(`Solicitud desconocida: ${kind}`);
}

const MAX_CLIENTES = 200;
const CLIENTE_COMPLETO = "CardCode,CardName,FederalTaxID,GroupCode,Territory,Phone1,Cellular,EmailAddress,Website,PayTermsGrpCode,SalesPersonCode,Currency,U_CentrodeCtos,BilltoDefault,ShipToDefault,BPAddresses,ContactEmployees";

/**
 * Clientes de SAP listos para ser cuentas del CRM: datos del socio de negocio con los nombres de su canal, zona,
 * condición de pago y asesor, sus direcciones de facturación y de entrega por defecto y sus personas de contacto.
 */
async function clientesParaImportar(sap, codigos) {
  if (!codigos.length) return [];
  const opcional = async (ruta, clave, valor) => {
    try { return new Map((await sap.lista(ruta)).map((r) => [clave(r), valor(r)])); } catch (e) { log(`AVISO ${ruta.split("?")[0]}:`, e?.message ?? e); return new Map(); }
  };
  const grupos = await opcional(q("BusinessPartnerGroups", { $select: "Code,Name" }), (g) => g.Code, (g) => g.Name);
  const territorios = await opcional(q("Territories", { $select: "TerritoryID,Description,Parent" }), (t) => t.TerritoryID, (t) => t);
  const pagos = await opcional(q("PaymentTermsTypes", { $select: "GroupNumber,PaymentTermsGroupName" }), (t) => t.GroupNumber, (t) => t.PaymentTermsGroupName);
  const vendedores = await opcional(q("SalesPersons", { $select: "SalesEmployeeCode,SalesEmployeeName" }), (v) => v.SalesEmployeeCode, (v) => v.SalesEmployeeName);
  const estados = await opcional(q("States", { $select: "Code,Country,Name" }), (e) => `${e.Country}|${e.Code}`, (e) => e.Name);
  const paises = await opcional(q("Countries", { $select: "Code,Name" }), (p) => p.Code, (p) => p.Name);
  const texto = (v) => (v === null || v === undefined ? "" : String(v).trim());
  const direccion = (lista, tipo, porDefecto) => {
    const propias = (lista ?? []).filter((d) => d.AddressType === tipo);
    const d = propias.find((x) => x.AddressName === porDefecto) ?? propias[0];
    if (!d) return null;
    return { street: [texto(d.Street), texto(d.Block)].filter(Boolean).join(" "), city: texto(d.City), state: estados.get(`${d.Country}|${d.State}`) ?? texto(d.County),
      country: d.Country === "CO" ? "Colombia" : paises.get(d.Country) ?? texto(d.Country) };
  };
  const filas = [];
  for (const codigo of codigos) {
    let bp;
    try { bp = await sap.get(`BusinessPartners(${encodeURIComponent(comillas(codigo))})?$select=${CLIENTE_COMPLETO}`); } catch (e) { log(`AVISO cliente ${codigo}:`, e?.message ?? e); continue; }
    if (!bp) continue;
    const t = territorios.get(bp.Territory);
    const padre = t && t.Parent > 0 ? territorios.get(t.Parent) : null;
    const vendedor = bp.SalesPersonCode > 0 ? texto(vendedores.get(bp.SalesPersonCode)) : "";
    filas.push({
      code: bp.CardCode, name: texto(bp.CardName), tax_id: texto(bp.FederalTaxID), channel: texto(grupos.get(bp.GroupCode)), zone: texto((padre ?? t)?.Description),
      phone: texto(bp.Phone1) || texto(bp.Cellular), email: texto(bp.EmailAddress), website: texto(bp.Website), payment_terms: texto(pagos.get(bp.PayTermsGrpCode)),
      cost_center: texto(bp.U_CentrodeCtos), seller: vendedor, currency: texto(bp.Currency) === "USD" ? "USD" : "",
      billing: direccion(bp.BPAddresses, "bo_BillTo", bp.BilltoDefault), shipping: direccion(bp.BPAddresses, "bo_ShipTo", bp.ShipToDefault),
      contacts: (bp.ContactEmployees ?? []).filter((p) => p.Active !== "tNO" && texto(p.Name)).map((p) => ({
        name: texto(p.Name), position: texto(p.Position), phone: texto(p.Phone1), mobile: texto(p.MobilePhone), email: texto(p.E_Mail) })),
    });
  }
  return filas;
}

/** Atiende las solicitudes pendientes del CRM (vista previa e importación de productos, importación de clientes) y termina. */
async function atender() {
  const cfg = leerConfig();
  const destino = await crm(cfg);
  const sap = new Sap(cfg);
  let n = 0;
  try {
    for (;;) {
      const solicitud = await destino.rpc("sap_agent_next_request");
      if (!solicitud) break;
      n++;
      log(`Solicitud ${solicitud.id} (${solicitud.kind})`);
      let resultado = null, error = null;
      try { resultado = await atenderUna(sap, destino, solicitud); } catch (e) { error = String(e?.message ?? e); log("ERROR", error); }
      await destino.rpc("sap_agent_finish_request", { p_id: solicitud.id, p_result: resultado, p_error: error });
    }
  } finally {
    await sap.logout();
    await destino.salir();
  }
  if (n) log(`${n} solicitudes atendidas`);
  return 0;
}

const xml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const launchctl = (...args) => execFileSync("/bin/launchctl", args, { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
const dominio = () => `gui/${process.getuid()}`;

const SOLICITUDES = `${ETIQUETA}.solicitudes`;
const plistDe = (etiqueta) => join(homedir(), "Library", "LaunchAgents", `${etiqueta}.plist`);

// El agente instalado corre desde su propia carpeta, fuera del repositorio: si la copia de trabajo cambia
// de rama o se borra, las tareas programadas siguen encontrando el programa.
const INSTALADO = join(homedir(), ".firplak-crm", "agente-sap");

/** Copia el agente y su única dependencia a la carpeta de instalación (o la actualiza). */
function copiarInstalacion() {
  if (resolve(AQUI) === resolve(INSTALADO)) return;
  mkdirSync(INSTALADO, { recursive: true });
  for (const archivo of ["agente.mjs", "LEEME.md"]) {
    if (existsSync(join(AQUI, archivo))) copyFileSync(join(AQUI, archivo), join(INSTALADO, archivo));
  }
  let version = "^2";
  try { version = JSON.parse(readFileSync(resolve(AQUI, "..", "node_modules", "@supabase", "supabase-js", "package.json"), "utf8")).version; } catch { /* sin copia local: la última 2.x */ }
  writeFileSync(join(INSTALADO, "package.json"), `${JSON.stringify({ name: "firplak-crm-agente-sap", private: true, type: "module", dependencies: { "@supabase/supabase-js": version } }, null, 2)}\n`);
  execFileSync("npm", ["install", "--prefer-offline", "--no-audit", "--no-fund", "--silent"], { cwd: INSTALADO, stdio: ["ignore", "ignore", "inherit"] });
  log(`Agente copiado a ${INSTALADO}`);
}

function plist(etiqueta, comando, programacion) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${etiqueta}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(process.execPath)}</string>
    <string>${xml(join(INSTALADO, "agente.mjs"))}</string>
    <string>${comando}</string>
  </array>
  <key>WorkingDirectory</key><string>${xml(INSTALADO)}</string>
${programacion}
  <key>StandardOutPath</key><string>${xml(REGISTRO)}</string>
  <key>StandardErrorPath</key><string>${xml(REGISTRO)}</string>
</dict>
</plist>
`;
}

function cargar(etiqueta, contenido) {
  mkdirSync(dirname(plistDe(etiqueta)), { recursive: true });
  writeFileSync(plistDe(etiqueta), contenido);
  try { launchctl("bootout", `${dominio()}/${etiqueta}`); } catch { /* no estaba cargado */ }
  launchctl("bootstrap", dominio(), plistDe(etiqueta));
}

function instalar() {
  if (process.platform !== "darwin") throw new Error("La instalación automática es para macOS.");
  leerConfig();
  copiarInstalacion();
  const horarios = [1, 2, 3, 4, 5].flatMap((dia) => HORAS.map((hora) => `      <dict><key>Weekday</key><integer>${dia}</integer><key>Hour</key><integer>${hora}</integer><key>Minute</key><integer>0</integer></dict>`)).join("\n");
  // Sincronización de cartera, pedidos e inventario: lunes a viernes, cada dos horas.
  cargar(ETIQUETA, plist(ETIQUETA, "correr", `  <key>StartCalendarInterval</key>\n  <array>\n${horarios}\n  </array>`));
  // Solicitudes del CRM (importar productos): se revisan cada minuto, todos los días.
  cargar(SOLICITUDES, plist(SOLICITUDES, "atender", "  <key>StartInterval</key><integer>60</integer>"));
  log(`Instalado: sincroniza de lunes a viernes a las ${HORAS.join(", ")} horas y revisa las solicitudes del CRM cada minuto. Registro: ${REGISTRO}`);
  return 0;
}

function desinstalar() {
  for (const etiqueta of [ETIQUETA, SOLICITUDES]) {
    try { launchctl("bootout", `${dominio()}/${etiqueta}`); } catch { /* no estaba cargado */ }
    rmSync(plistDe(etiqueta), { force: true });
  }
  log("Desinstalado: ya no corre solo.");
  return 0;
}

function estado() {
  const cargado = (etiqueta) => { try { launchctl("print", `${dominio()}/${etiqueta}`); return true; } catch { return false; } };
  log(cargado(ETIQUETA) ? `Sincronización instalada: lunes a viernes a las ${HORAS.join(", ")} horas.` : "La sincronización no está instalada para correr sola.");
  log(cargado(SOLICITUDES) ? "Solicitudes del CRM: se revisan cada minuto." : "Las solicitudes del CRM no se están revisando (falta instalar).");
  log(`Configuración: ${CONFIG_PATH} ${existsSync(CONFIG_PATH) ? "(existe)" : "(falta)"} · Registro: ${REGISTRO}`);
  return 0;
}

const [comando = "", ...resto] = process.argv.slice(2);
const comandos = { correr: () => correr({ ahora: resto.includes("--ahora") }), probar, muestra: () => muestra(resto), buscar: () => buscar(resto), campos: () => campos(resto), centros: () => centros(resto), monedas: () => monedas(resto), destino: () => destino(resto), atender, ventas, instalar, desinstalar, estado };
if (!comandos[comando]) {
  console.log("Uso: node agente-sap/agente.mjs <correr|atender|ventas|probar|muestra|buscar|campos|monedas|destino|instalar|desinstalar|estado> [--ahora]");
  process.exit(2);
}
/** Termina el programa. Con una lectura colgada por macOS, la salida normal también se queda esperando: se corta. */
function terminar(codigo) {
  if (lecturaColgada) process.kill(process.pid, "SIGKILL");
  process.exit(codigo);
}
try {
  terminar(await comandos[comando]());
} catch (e) {
  log("ERROR", e.message);
  terminar(1);
}
