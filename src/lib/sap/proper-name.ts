/**
 * Nombre propio para lo que llega de SAP en mayúsculas (clientes, familias, zonas, vendedores): «ALMACENES ACME S A S»
 * se muestra «Almacenes Acme S.A.S.». Es la misma regla con la que el CRM guarda los nombres (`normalize_name`), y solo
 * cambia cómo se ve: la clave con la que se filtra sigue siendo la de SAP. Un texto que ya trae minúsculas se respeta.
 */
const PREPS = new Set(["de", "del", "y", "e", "o", "u", "en", "a", "al", "con", "por", "para", "sin", "sobre", "entre"]);
const ARTICLES = new Set(["el", "la", "los", "las"]);
const SUFFIXES: Record<string, string> = {
  "s.a.s.": "S.A.S.", "s.a.s": "S.A.S.", sas: "S.A.S.", "s.a.": "S.A.", "s.a": "S.A.", sa: "S.A.", ltda: "Ltda.", "ltda.": "Ltda.",
  "e.u.": "E.U.", "c.i.": "C.I.", "d.c.": "D.C.", "s.c.a.": "S.C.A.", "s.c.s.": "S.C.S.",
  srl: "SRL", "s.r.l.": "S.R.L.", "s.r.l": "S.R.L.", llc: "LLC", "l.l.c.": "L.L.C.", inc: "Inc.", "inc.": "Inc.", corp: "Corp.", "corp.": "Corp.",
};
const ROMAN = /^(ii|iii|iv|vi|vii|viii|ix|xi|xii|xiii|xiv|xv)$/;

export function properName(text: string | null | undefined): string {
  if (!text) return text ?? "";
  if (/\p{Ll}/u.test(text)) return text;
  // SAP escribe la forma societaria con letras sueltas: «S A S», «S A».
  const words = text.trim().replace(/\s+/g, " ").toLowerCase().replace(/\bs a s\b/g, "s.a.s.").replace(/\bs a$/, "s.a.").split(" ");
  return words.map((word, i) => {
    const prev = words[i - 1];
    if (i > 0 && SUFFIXES[word]) return SUFFIXES[word];
    if (i > 0 && PREPS.has(word)) return word;
    if (i > 0 && ARTICLES.has(word) && PREPS.has(prev)) return word;
    if (/^[a-z](&[a-z])+$/.test(word) || /^([a-z]\.){2,}$/.test(word) || ROMAN.test(word)) return word.toUpperCase();
    // Siglas cortas sin vocales («HG», «CMS») se quedan en mayúscula.
    if (/^[bcdfghjklmnpqrstvwxz]{2,4}$/.test(word)) return word.toUpperCase();
    return word.split("-").map((part) => part.replace(/^([^\p{L}\p{N}]*)(\p{L})/u, (_, lead: string, first: string) => lead + first.toUpperCase())).join("-");
  }).join(" ");
}
