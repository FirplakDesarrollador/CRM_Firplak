"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Flag, Trash2, X } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { SearchPick } from "@/components/meetings/SearchPick";
import { todayISO } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import { emptyMinutes, isMinutesDraft } from "@/lib/offline/outbox";
import { requestSend, updateOutbox } from "@/lib/offline/store";
import type { OfflineContact, OfflineMinutes, OfflineOpportunity, OutboxItem } from "@/lib/offline/types";
import { Rejection, savedNotice, Shell } from "./OfflineForms";
import { closeForm } from "./route";

// El acta de una reunión, llevada sin señal. Es la misma del CRM (objetivo, lo que se habló, quiénes estuvieron y
// compromisos), pero cada cambio queda en la bandeja de salida de este dispositivo. Mientras se escribe no se envía;
// al tocar «Terminar reunión» queda lista y sale sola al CRM cuando haya conexión: allá se completa la reunión y
// nacen las tareas, con la hora en que de verdad empezó y terminó.
//
// Sin señal no se conocen los compañeros: un compromiso nuestro queda a nombre de quien lleva el acta (en el CRM se
// puede reasignar la tarea). Los compromisos abiertos de reuniones anteriores tampoco están aquí.

type Row = OfflineMinutes["commitments"][number];
const blank = (): Row => ({ description: "", due_date: "", responsible: "us", assignee_id: null, opportunity_id: null });
/** Siempre dos renglones al empezar y uno vacío al final. */
const withSpare = (rows: Row[]) => {
  const out = rows.slice();
  while (out.length < 2 || out[out.length - 1].description.trim()) out.push(blank());
  return out;
};

export function OfflineMinutesForm({ item, contacts, opportunities }: {
  /** El acta en la bandeja de salida: en curso, terminada sin enviar o rechazada por el CRM. */
  item: OutboxItem;
  contacts: OfflineContact[];
  /** Oportunidades abiertas descargadas, para decir de qué obra es cada compromiso. */
  opportunities: OfflineOpportunity[];
}) {
  const t = useT();
  const initial = item.minutes ?? emptyMinutes();
  // Mientras la reunión está en curso se guarda sola; un acta ya terminada se corrige y se vuelve a enviar con el botón.
  const [live] = useState(() => isMinutesDraft(item));
  const [objective, setObjective] = useState(initial.objective);
  const [context, setContext] = useState(initial.context);
  const [inPerson, setInPerson] = useState(initial.in_person);
  const [attendees, setAttendees] = useState<string[]>(initial.attendees);
  const [rows, setRows] = useState<Row[]>(() => withSpare(initial.commitments));
  const [saved, setSaved] = useState<"idle" | "saved" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const dirty = useRef(false);
  const done = useRef(false);

  const account = item.values.account_id ?? opportunities.find((o) => o.id === item.values.opportunity_id)?.account_id ?? null;
  const people = account ? contacts.filter((c) => c.account_id === account) : [];
  // Reunión de una oportunidad: todo es de esa obra. Reunión de la cuenta: cada compromiso puede ser de una obra.
  const works = !item.values.opportunity_id && account ? opportunities.filter((o) => o.account_id === account) : [];

  const draft = (): OfflineMinutes => ({
    objective, context, in_person: inPerson, attendees,
    commitments: rows.filter((r) => r.description.trim()),
  });
  const latest = useRef(draft);
  useEffect(() => { latest.current = draft; });

  const touch = () => { dirty.current = true; setSaved("idle"); };
  // Guardado en el dispositivo: medio segundo después del último cambio, y al salir de la pantalla.
  useEffect(() => {
    if (!live || !dirty.current) return;
    const timer = setTimeout(() => {
      if (done.current) return;
      dirty.current = false;
      updateOutbox(item.id, { minutes: latest.current() })
        .then(() => setSaved((s) => (dirty.current ? s : "saved")))
        .catch(() => { dirty.current = true; setSaved("error"); });
    }, 500);
    return () => clearTimeout(timer);
  }, [live, item.id, objective, context, inPerson, attendees, rows]);
  useEffect(() => {
    if (!live) return;
    const flush = () => { if (dirty.current && !done.current) void updateOutbox(item.id, { minutes: latest.current() }).catch(() => undefined); };
    window.addEventListener("pagehide", flush);
    return () => { window.removeEventListener("pagehide", flush); flush(); };
  }, [live, item.id]);

  const setRow = (i: number, patch: Partial<Row>) => { touch(); setRows((prev) => withSpare(prev.map((r, k) => (k === i ? { ...r, ...patch } : r)))); };
  const removeRow = (i: number) => { touch(); setRows((prev) => withSpare(prev.filter((_, k) => k !== i))); };

  const finish = async () => {
    if (!objective.trim()) { setError("Escribe el objetivo de la reunión antes de terminarla."); document.getElementById("acta-objetivo")?.focus(); return; }
    if (rows.some((r) => r.description.trim() && !r.due_date)) { setError("Cada compromiso necesita su fecha."); return; }
    setError(null);
    setFinishing(true);
    done.current = true;
    // La hora en que terminó es la de este momento; si se está corrigiendo un acta ya terminada, se conserva la suya.
    const { draft: _open, ...values } = item.values;
    void _open;
    try {
      await updateOutbox(item.id, {
        minutes: draft(),
        values: { ...values, finished_at: item.values.finished_at ?? new Date().toISOString() },
        status: "pending", reason: null, errors: undefined,
      });
      requestSend();
      savedNotice(t);
      closeForm();
    } catch {
      done.current = false;
      setFinishing(false);
      setError("No se pudo guardar en este dispositivo. Revisa que el navegador tenga espacio y vuelve a intentar.");
    }
  };

  return (
    <Shell
      bare
      title={item.title}
      help={t(live
        ? "Acta de la reunión. Lo que escribes queda guardado en este dispositivo; al terminar la reunión se envía al CRM cuando haya conexión."
        : "Corrige el acta y vuelve a enviarla. Queda guardada en este dispositivo hasta que llegue al CRM.")}
    >
      <div className="acta" data-testid="acta-sin-senal">
        <Rejection item={item} others={(item.errors ?? []).map((e) => `${e.label}: ${e.message}`)} />
        <section className="card acta-bloque">
          <label className="label" htmlFor="acta-objetivo">{t("Objetivo de la reunión")}</label>
          <textarea id="acta-objetivo" className="textarea acta-texto" rows={2} value={objective} maxLength={2000}
            placeholder={t("Para qué se reunieron")} onChange={(e) => { touch(); setObjective(e.target.value); }} />
          <label className="label mt-3" htmlFor="acta-contexto">{t("Lo que se habló")}</label>
          <textarea id="acta-contexto" className="textarea acta-texto" rows={5} value={context} maxLength={8000}
            placeholder={t("Contexto, observaciones y acuerdos")} onChange={(e) => { touch(); setContext(e.target.value); }} />
          <p className="help mt-1 md:hidden">{t("Para dictar, toca el micrófono del teclado.")}</p>
        </section>

        {people.length > 0 && (
          <section className="card acta-bloque">
            <h3 className="acta-titulo">{t("Quiénes estuvieron")}</h3>
            {attendees.length > 0 && (
              <ul className="acta-fichas" data-testid="acta-asistentes">
                {people.filter((c) => attendees.includes(c.id)).map((c) => (
                  <li key={c.id} className="acta-ficha">
                    <span className="min-w-0 truncate">{c.full_name}{c.title ? <span className="text-muted"> · {c.title}</span> : null}</span>
                    <button type="button" aria-label={`${t("Quitar")} ${c.full_name}`} onClick={() => { touch(); setAttendees((prev) => prev.filter((id) => id !== c.id)); }}><X size={14} /></button>
                  </li>
                ))}
              </ul>
            )}
            <SearchPick label={t("Agregar asistente")} placeholder="Buscar contacto por nombre o cargo"
              emptyText={attendees.length === people.length ? "Ya están todos los contactos de la cuenta" : "Sin resultados"}
              testId="acta-buscar-asistente"
              options={people.filter((c) => !attendees.includes(c.id)).map((c) => ({ id: c.id, label: c.full_name, sub: c.title }))}
              onPick={(o) => { touch(); setAttendees((prev) => [...prev, o.id]); }} />
          </section>
        )}

        <section className="card acta-bloque">
          <h3 className="acta-titulo">{t("Compromisos")}</h3>
          <p className="acta-ayuda">{t("Los nuestros nacen como tareas tuyas cuando el acta llegue al CRM. Los del cliente quedan en el acta con su fecha.")}</p>
          <ol className="acta-compromisos">
            {rows.map((row, i) => (
              <li key={i} className="acta-compromiso" data-testid="acta-compromiso">
                <input className="input acta-que" value={row.description} maxLength={500} aria-label={`${t("Compromiso")} ${i + 1}`}
                  placeholder={t(i === 0 ? "Qué se va a hacer" : "Otro compromiso")} onChange={(e) => setRow(i, { description: e.target.value })} />
                {row.description.trim() && (
                  <div className="acta-detalle">
                    <input type="date" className={`input ${row.due_date ? "" : "acta-falta"}`} value={row.due_date} min={todayISO()}
                      aria-label={t("Fecha de compromiso")} onChange={(e) => setRow(i, { due_date: e.target.value })} />
                    <select className="select" aria-label={t("Responsable")} value={row.responsible}
                      onChange={(e) => setRow(i, { responsible: e.target.value === "customer" ? "customer" : "us", assignee_id: null })}>
                      <option value="us">{t("Yo")}</option>
                      <option value="customer">{t("El cliente")}</option>
                    </select>
                    {works.length > 0 && (
                      <SearchPick label={t("Obra")} placeholder="Buscar obra" testId="acta-obra"
                        value={row.opportunity_id ? { id: row.opportunity_id, label: works.find((o) => o.id === row.opportunity_id)?.name ?? "" } : { id: "", label: t("Toda la cuenta") }}
                        options={[{ id: "", label: t("Toda la cuenta") }, ...works.map((o) => ({ id: o.id, label: o.name }))]}
                        onPick={(o) => setRow(i, { opportunity_id: o.id || null })} />
                    )}
                    <button type="button" className="btn btn-ghost acta-quitar" aria-label={t("Quitar compromiso")} onClick={() => removeRow(i)}><Trash2 size={16} /></button>
                  </div>
                )}
              </li>
            ))}
          </ol>
        </section>

        {error && <Alert tone="error">{t(error)}</Alert>}

        <div className="acta-pie">
          <label className="casilla-toque">
            <input type="checkbox" checked={inPerson} data-testid="acta-presencial" onChange={(e) => { touch(); setInPerson(e.target.checked); }} />
            <span>{t("Fue presencial: registrar también la visita")}</span>
          </label>
          <span className="acta-guardado" role="status" data-testid="acta-guardado">
            {saved === "saved" ? <><Check size={14} /> {t("Guardado en este dispositivo")}</> : saved === "error" ? t("No se pudo guardar en este dispositivo.") : null}
          </span>
          <button type="button" className="btn btn-primary" disabled={finishing} data-testid="acta-terminar" onClick={() => void finish()}>
            <Flag size={16} /> {t(finishing ? "Guardando…" : live ? "Terminar reunión" : "Guardar y enviar")}
          </button>
        </div>
      </div>
    </Shell>
  );
}
