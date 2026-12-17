"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { BookUser } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { useT } from "@/lib/i18n/client";
import { fromPicker, parseLoose, parseVCard, type ImportedContact } from "@/lib/contacts/card";
import type { LookupOption } from "./LookupInput";

type Picker = { select: (props: string[], opts?: { multiple?: boolean }) => Promise<{ name?: string[]; tel?: string[]; email?: string[] }[]> };
const pickerOf = () => (navigator as Navigator & { contacts?: Picker }).contacts;

/** Para que el teclado del teléfono ofrezca traer un contacto de la agenda (iPhone: «Autorrellenar contacto»). */
const HINTS: Record<string, string> = {
  first_name: "given-name", last_name: "family-name", email: "email", mobile: "tel", title: "organization-title", company: "organization",
};
const LABELS: Record<string, string> = {
  first_name: "Nombres", last_name: "Apellidos", mobile: "Celular", phone: "Teléfono", email: "Correo", title: "Cargo", company: "Empresa",
};

async function lookup(object: string, q: string): Promise<LookupOption[]> {
  try {
    const res = await fetch(`/api/lookup?${new URLSearchParams({ object, q })}`);
    return res.ok ? ((await res.json()).results ?? []) : [];
  } catch {
    return [];
  }
}

/**
 * «Importar contacto» al crear un contacto o un prospecto en el celular. En Android abre la agenda del teléfono
 * (`navigator.contacts`); donde no existe (iPhone) sube una hoja para elegir la tarjeta `.vcf` que comparte Contactos
 * o pegar un contacto copiado. Llena los campos del formulario que ya están en pantalla; nada se guarda solo.
 */
export function ContactImport({ object, path }: { object: "contacts" | "leads"; path: string }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<"como" | "pegar" | "elegir">("como");
  const [pasted, setPasted] = useState("");
  // Contacto con varios celulares o correos: se pregunta cuál antes de llenar.
  const [pending, setPending] = useState<ImportedContact | null>(null);
  const [choice, setChoice] = useState({ mobile: "", email: "" });
  const [inline, setInline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filled, setFilled] = useState<string[]>([]);
  const [account, setAccount] = useState<{ org: string; match: LookupOption | null } | null>(null);
  const [repeated, setRepeated] = useState<LookupOption[]>([]);

  const form = () => box.current?.closest("form") ?? null;

  useEffect(() => {
    const el = form();
    if (!el || !window.matchMedia("(max-width: 767.98px)").matches) return;
    for (const [name, hint] of Object.entries(HINTS)) {
      const input = el.elements.namedItem(name);
      if (input instanceof HTMLInputElement) input.autocomplete = hint as AutoFill;
    }
    // Un campo importado deja de estar marcado cuando la persona lo corrige.
    const onInput = (e: Event) => {
      if (e.isTrusted && e.target instanceof HTMLElement) delete e.target.dataset.importado;
    };
    el.addEventListener("input", onInput);
    return () => el.removeEventListener("input", onInput);
  }, []);

  const open = (to: typeof step) => {
    setStep(to);
    if (sheet.current?.showPopover) {
      if (!sheet.current.matches(":popover-open")) sheet.current.showPopover();
    } else setInline(true);
  };
  const close = () => {
    if (sheet.current?.matches?.(":popover-open")) sheet.current.hidePopover();
    setInline(false);
  };

  const apply = (c: ImportedContact, mobile: string, email: string) => {
    const el = form();
    if (!el) return;
    const phone = c.phones.find((p) => !p.mobile)?.value ?? "";
    const values: Record<string, string> = {
      first_name: c.firstName, last_name: c.lastName, mobile, phone, email, title: c.title, company: c.org,
    };
    const done: string[] = [];
    for (const [name, value] of Object.entries(values)) {
      const input = el.elements.namedItem(name);
      if (!value || !(input instanceof HTMLInputElement)) continue;
      input.value = value;
      input.dataset.importado = "";
      // El borrador del formulario se entera como si se hubiera escrito.
      input.dispatchEvent(new Event("input", { bubbles: true }));
      done.push(LABELS[name]);
    }
    setFilled(done);
    setError(null);
    setPending(null);
    close();
    // La cuenta nunca se asigna sola: se busca la empresa de la agenda y la persona la confirma.
    const accountInput = el.elements.namedItem("account_id");
    setAccount(null);
    if (c.org && accountInput instanceof HTMLInputElement && !accountInput.value) {
      const org = c.org;
      void (async () => {
        const first = (await lookup("accounts", org))[0] ?? (await lookup("accounts", org.split(" ").slice(0, 2).join(" ")))[0] ?? null;
        setAccount({ org, match: first });
      })();
    }
    // Aviso temprano de repetidos; al guardar el CRM lo revisa de nuevo con su regla completa.
    setRepeated([]);
    void (async () => {
      const found = [...(email ? await lookup(object, email) : []), ...(mobile ? await lookup(object, mobile) : [])];
      setRepeated(found.filter((r, i) => found.findIndex((x) => x.id === r.id) === i).slice(0, 3));
    })();
  };

  const take = (c: ImportedContact | null) => {
    if (!c) {
      setError("No pude leer ese contacto. Revisa que sea la tarjeta de una persona o escribe los datos.");
      close();
      return;
    }
    const mobiles = c.phones.filter((p) => p.mobile);
    // Sin celular reconocible y con un solo número, ese número es el que hay.
    const single = !mobiles.length && c.phones.length === 1 ? c.phones[0].value : "";
    if (single) c = { ...c, phones: [{ value: single, mobile: true }] };
    const options = c.phones.filter((p) => p.mobile);
    if (options.length > 1 || c.emails.length > 1) {
      setPending(c);
      setChoice({ mobile: options[0]?.value ?? "", email: c.emails[0] ?? "" });
      open("elegir");
      return;
    }
    apply(c, options[0]?.value ?? "", c.emails[0] ?? "");
  };

  const start = async () => {
    const picker = pickerOf();
    if (!picker?.select) return open("como");
    try {
      const [picked] = await picker.select(["name", "tel", "email"], { multiple: false });
      if (picked) take(fromPicker(picked));
    } catch {
      // La persona cerró la agenda o el teléfono no la abrió: queda el otro camino.
      open("como");
    }
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const chosen = e.target.files?.[0];
    e.target.value = "";
    if (chosen) take(parseVCard(await chosen.text()));
  };

  const toPaste = async () => {
    setStep("pegar");
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) setPasted(text);
    } catch {
      /* sin permiso para leer el portapapeles: se pega a mano */
    }
  };

  const confirmAccount = () => {
    if (!account?.match) return;
    form()?.dispatchEvent(new CustomEvent("lookup:set", { detail: { name: "account_id", item: account.match } }));
    setAccount(null);
  };
  const searchAccount = () => {
    setAccount(null);
    document.getElementById("f-account_id")?.focus();
  };

  const mobiles = pending?.phones.filter((p) => p.mobile) ?? [];
  return (
    <div ref={box} className="importar space-y-3 md:hidden" data-testid="importar-contacto">
      <button type="button" className="importar-boton" onClick={start}>
        <BookUser size={19} aria-hidden="true" /> {t("Importar contacto")}
      </button>
      {!filled.length && !error && <p className="importar-pie">{t("Trae nombre, celular y correo desde tu agenda")}</p>}
      {error && <Alert tone="error">{t(error)}</Alert>}
      {filled.length > 0 && (
        <Alert tone="success">
          <span data-testid="importar-listo">{t("De tu agenda:")} {filled.map((f) => t(f)).join(", ")}. {t("Revisa y guarda.")}</span>
        </Alert>
      )}
      {repeated.length > 0 && (
        <Alert tone="warning">
          <p>{t(object === "leads" ? "Ya hay un prospecto con ese celular o correo:" : "Ya hay un contacto con ese celular o correo:")}</p>
          <ul className="mt-1 space-y-1" data-testid="importar-repetido">
            {repeated.map((r) => (
              <li key={r.id}>
                <Link href={`${path}/${r.id}`} className="link">{r.label}</Link>
                {r.sub && <span> · {r.sub}</span>}
              </li>
            ))}
          </ul>
        </Alert>
      )}
      {account && (
        <div className="importar-cuenta" data-testid="importar-cuenta">
          {account.match ? (
            <>
              <p>{t("En tu agenda dice")} «{account.org}». {t("¿Es esta cuenta?")}</p>
              <p className="importar-cuenta-nombre">{account.match.label}{account.match.sub && <small> · {account.match.sub}</small>}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-primary" onClick={confirmAccount}>{t("Sí, esta")}</button>
                <button type="button" className="btn" onClick={searchAccount}>{t("Buscar otra")}</button>
              </div>
            </>
          ) : (
            <>
              <p>{t("En tu agenda dice")} «{account.org}». {t("No encontré esa cuenta; búscala abajo.")}</p>
              <button type="button" className="btn mt-2" onClick={searchAccount}>{t("Buscar cuenta")}</button>
            </>
          )}
        </div>
      )}
      <input ref={file} type="file" accept=".vcf,text/vcard,text/x-vcard,text/directory" className="sr-only" tabIndex={-1}
        aria-label={t("Tarjeta de contacto")} onChange={onFile} />
      <div ref={sheet} popover="auto" className={`importar-hoja ${inline ? "importar-en-linea" : ""}`} aria-label={t("Importar contacto")}>
        {step === "como" && (
          <>
            <p className="importar-titulo">{t("Importar desde tu teléfono")}</p>
            <ol className="importar-pasos">
              <li>{t("En Contactos abre la persona y toca «Compartir contacto».")}</li>
              <li>{t("Elige «Guardar en Archivos».")}</li>
              <li>{t("Vuelve aquí y elige esa tarjeta.")}</li>
            </ol>
            <button type="button" className="btn btn-primary w-full" onClick={() => file.current?.click()}>{t("Elegir tarjeta")}</button>
            <button type="button" className="importar-otro" onClick={toPaste}>{t("Pegar un contacto copiado")}</button>
          </>
        )}
        {step === "pegar" && (
          <>
            <p className="importar-titulo">{t("Pegar un contacto copiado")}</p>
            <textarea className="textarea" rows={5} value={pasted} onChange={(e) => setPasted(e.target.value)}
              aria-label={t("Contacto copiado")} placeholder={t("Pega aquí el nombre, el celular y el correo")} />
            <button type="button" className="btn btn-primary mt-3 w-full" disabled={!pasted.trim()} onClick={() => take(parseLoose(pasted))}>
              {t("Usar estos datos")}
            </button>
            <button type="button" className="importar-otro" onClick={() => setStep("como")}>{t("Volver")}</button>
          </>
        )}
        {step === "elegir" && pending && (
          <>
            <p className="importar-titulo">{t("Este contacto tiene varios datos")}</p>
            {mobiles.length > 1 && (
              <fieldset className="importar-grupo">
                <legend>{t("¿Cuál celular?")}</legend>
                {mobiles.map((p) => (
                  <label key={p.value}><input type="radio" checked={choice.mobile === p.value} onChange={() => setChoice((c) => ({ ...c, mobile: p.value }))} /> {p.value}</label>
                ))}
              </fieldset>
            )}
            {pending.emails.length > 1 && (
              <fieldset className="importar-grupo">
                <legend>{t("¿Cuál correo?")}</legend>
                {pending.emails.map((m) => (
                  <label key={m}><input type="radio" checked={choice.email === m} onChange={() => setChoice((c) => ({ ...c, email: m }))} /> {m}</label>
                ))}
              </fieldset>
            )}
            <button type="button" className="btn btn-primary mt-3 w-full" onClick={() => apply(pending, choice.mobile, choice.email)}>{t("Usar estos datos")}</button>
          </>
        )}
      </div>
    </div>
  );
}
