/** Lo que se trae de la agenda del teléfono para llenar un contacto o un prospecto. */
export type ImportedContact = {
  firstName: string;
  lastName: string;
  title: string;
  org: string;
  phones: { value: string; mobile: boolean }[];
  emails: string[];
};

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE = /\+?\d[\d\s().-]{5,}\d/;
const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** Celular colombiano (10 dígitos que empiezan por 3, con o sin el 57) o internacional marcado como tal. */
export function looksMobile(phone: string) {
  const digits = phone.replace(/\D/g, "").replace(/^(00)?57(?=3\d{9}$)/, "");
  return /^3\d{9}$/.test(digits);
}

/**
 * Parte un nombre completo en nombres y apellidos. La agenda no siempre los separa: con dos palabras es nombre y
 * apellido; con tres, un nombre y dos apellidos; con cuatro o más, dos nombres y el resto apellidos.
 */
export function splitName(full: string) {
  const words = clean(full).split(" ").filter(Boolean);
  if (words.length <= 1) return { firstName: "", lastName: words[0] ?? "" };
  const given = words.length >= 4 ? 2 : 1;
  return { firstName: words.slice(0, given).join(" "), lastName: words.slice(given).join(" ") };
}

function finish(c: ImportedContact): ImportedContact | null {
  const seen = new Set<string>();
  const phones = c.phones.map((p) => ({ ...p, value: clean(p.value) })).filter((p) => {
    const key = p.value.replace(/\D/g, "");
    if (key.length < 6 || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const emails = [...new Set(c.emails.map((e) => clean(e).toLowerCase()).filter((e) => EMAIL.test(e)))];
  const out = { firstName: clean(c.firstName), lastName: clean(c.lastName), title: clean(c.title), org: clean(c.org), phones, emails };
  return out.firstName || out.lastName || phones.length || emails.length ? out : null;
}

const unescape = (s: string) => s.replace(/\\n/gi, " ").replace(/\\([,;:\\])/g, "$1");
/** Las partes de un valor separadas por `;` sin escapar. */
const pieces = (s: string) => s.split(/(?<!\\);/).map(unescape);

function quotedPrintable(s: string) {
  const bytes: number[] = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "=" && /^[0-9A-F]{2}$/i.test(s.slice(i + 1, i + 3))) {
      bytes.push(parseInt(s.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(...new TextEncoder().encode(s[i]));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/** La primera tarjeta de un archivo `.vcf` (vCard 2.1, 3.0 o 4.0), como la comparte Contactos en iPhone o Android. */
export function parseVCard(text: string): ImportedContact | null {
  const start = text.search(/BEGIN:VCARD/i);
  if (start < 0) return null;
  const body = text.slice(start).split(/END:VCARD/i)[0]
    .replace(/=\r?\n/g, "") // líneas partidas de quoted-printable
    .replace(/\r?\n[ \t]/g, ""); // líneas plegadas
  const c: ImportedContact = { firstName: "", lastName: "", title: "", org: "", phones: [], emails: [] };
  let fullName = "";
  for (const line of body.split(/\r?\n/)) {
    const at = line.indexOf(":");
    if (at < 0) continue;
    const [rawName, ...params] = line.slice(0, at).split(";");
    const name = rawName.split(".").pop()!.toUpperCase();
    const meta = params.join(";").toUpperCase();
    let value = line.slice(at + 1);
    if (meta.includes("QUOTED-PRINTABLE")) value = quotedPrintable(value);
    if (name === "N") {
      const [family, given, additional] = pieces(value);
      c.lastName = family ?? "";
      c.firstName = [given, additional].filter(Boolean).join(" ");
    } else if (name === "FN") fullName = unescape(value);
    else if (name === "ORG") c.org = pieces(value)[0] ?? "";
    else if (name === "TITLE") c.title = unescape(value);
    else if (name === "EMAIL") c.emails.push(unescape(value));
    else if (name === "TEL") {
      const phone = unescape(value).replace(/^tel:/i, "");
      c.phones.push({ value: phone, mobile: /CELL|IPHONE|MOBILE/.test(meta) || looksMobile(phone) });
    }
  }
  if (!c.firstName && !c.lastName && fullName) Object.assign(c, splitName(fullName));
  // Una empresa guardada como contacto no trae nombre de persona.
  return finish(c);
}

/** Texto suelto pegado desde la agenda: saca el correo y los teléfonos, y toma la primera línea restante como nombre. */
export function parseLoose(text: string): ImportedContact | null {
  if (/BEGIN:VCARD/i.test(text)) return parseVCard(text);
  const c: ImportedContact = { firstName: "", lastName: "", title: "", org: "", phones: [], emails: [] };
  const rest: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = raw;
    for (let m = EMAIL.exec(line); m; m = EMAIL.exec(line)) {
      c.emails.push(m[0]);
      line = line.replace(m[0], " ");
    }
    for (let m = PHONE.exec(line); m; m = PHONE.exec(line)) {
      c.phones.push({ value: m[0], mobile: looksMobile(m[0]) });
      line = line.replace(m[0], " ");
    }
    // Lo que queda de «Celular: …» o «Correo: …» es solo el rótulo.
    line = clean(line.replace(/^[^:]{1,20}:\s*$/, ""));
    if (line && /\p{L}{2}/u.test(line)) rest.push(line);
  }
  if (rest[0]) Object.assign(c, splitName(rest[0]));
  if (rest[1]) c.org = rest[1];
  return finish(c);
}

/** Lo que devuelve el selector de contactos de Android (`navigator.contacts.select`). */
export function fromPicker(picked: { name?: string[]; tel?: string[]; email?: string[] } | undefined): ImportedContact | null {
  if (!picked) return null;
  return finish({
    ...splitName(picked.name?.[0] ?? ""), title: "", org: "",
    phones: (picked.tel ?? []).map((value) => ({ value, mobile: looksMobile(value) })),
    emails: picked.email ?? [],
  });
}
