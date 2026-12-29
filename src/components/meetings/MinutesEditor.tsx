"use client";

import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, CloudOff, Flag, Smartphone, Trash2, X } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { useT } from "@/lib/i18n/client";
import { SearchPick } from "./SearchPick";
import { finishMeeting, saveMinutesDraft, type MinutesDraft } from "@/lib/records/meeting-actions";

// Acta de reunión: el asesor escribe mientras conversa. Se guarda sola a los pocos segundos de dejar de escribir;
// los compromisos son renglones que crecen (siempre queda uno vacío al final). «Terminar reunión» la completa
// y crea las tareas.
//
// Sin señal no se pierde nada: cada cambio queda también en este equipo (localStorage) hasta que el servidor lo
// confirma. Si la página se cierra o se recarga sin haber alcanzado a guardar, al volver se recupera lo escrito
// y se envía; el envío se reintenta solo cuando vuelve la señal.

type Row = MinutesDraft["commitments"][number];
const blank = (): Row => ({ description: "", due_date: "", responsible: "us", assignee_id: null, opportunity_id: null });
/** Siempre dos renglones al empezar y uno vacío al final. */
const withSpare = (rows: Row[]) => {
  const out = rows.slice();
  while (out.length < 2 || out[out.length - 1].description.trim()) out.push(blank());
  return out;
};

type EditorProps = {
  activityId: string;
  initial: MinutesDraft;
  contacts: { id: string; name: string; title: string | null }[];
  /** Vacío cuando la reunión es de una oportunidad: todos los compromisos son de esa obra. */
  opportunities: { id: string; name: string }[];
  users: { id: string; name: string }[];
  me: string;
  today: string;
};

const localKey = (activityId: string) => `crm_acta_${activityId}`;
const noop = () => () => undefined;
/** Lo escrito que no alcanzó a llegar al servidor, si lo hay y sirve. */
function readLocal(activityId: string): MinutesDraft | null {
  try {
    const d = JSON.parse(localStorage.getItem(localKey(activityId)) ?? "null") as MinutesDraft | null;
    return d && typeof d.objective === "string" && Array.isArray(d.attendees) && Array.isArray(d.commitments) ? d : null;
  } catch { return null; }
}

/** El editor se dibuja solo en el navegador: antes de mostrarlo hay que saber si quedó algo guardado en el equipo. */
export function MinutesEditor(props: EditorProps) {
  const mounted = useSyncExternalStore(noop, () => true, () => false);
  if (!mounted) return <div className="acta" aria-busy="true"><section className="card acta-bloque acta-cargando" /></div>;
  return <Editor {...props} />;
}

function Editor({ activityId, initial: fromServer, contacts, opportunities, users, me, today }: EditorProps) {
  const t = useT();
  const router = useRouter();
  // Lo guardado en el equipo manda sobre lo del servidor: solo existe mientras hay cambios sin confirmar.
  const [recovered] = useState(() => readLocal(activityId));
  const initial = recovered ?? fromServer;
  const [retry, setRetry] = useState(0);
  const [objective, setObjective] = useState(initial.objective);
  const [context, setContext] = useState(initial.context);
  const [inPerson, setInPerson] = useState(initial.in_person);
  const [attendees, setAttendees] = useState<string[]>(initial.attendees);
  const [rows, setRows] = useState<Row[]>(() => withSpare(initial.commitments));
  const [saved, setSaved] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [finishing, startFinish] = useTransition();
  const dirty = useRef(Boolean(recovered));
  const done = useRef(false);

  const draft = (): MinutesDraft => ({
    objective, context, in_person: inPerson, attendees,
    commitments: rows.filter((r) => r.description.trim()),
  });
  const latest = useRef(draft);
  useEffect(() => { latest.current = draft; });

  const touch = () => { dirty.current = true; setSaved("idle"); };
  // Guardado automático: 1,5 s después del último cambio, y al salir de la pantalla si quedó algo sin guardar.
  useEffect(() => {
    if (!dirty.current) return;
    const timer = setTimeout(async () => {
      if (done.current) return;
      dirty.current = false;
      setSaved("saving");
      const result = await saveMinutesDraft(activityId, latest.current()).catch(() => ({ message: "sin señal" }));
      if (done.current) return;
      if ("ok" in result && result.ok) {
        if (!dirty.current) { try { localStorage.removeItem(localKey(activityId)); } catch { /* sin almacenamiento */ } }
        setSaved((s) => (dirty.current ? s : "saved"));
      } else { dirty.current = true; setSaved("error"); }
    }, 1500);
    return () => clearTimeout(timer);
  }, [activityId, objective, context, inPerson, attendees, rows, retry]);
  // Copia en el equipo de cada cambio sin confirmar.
  useEffect(() => {
    if (!dirty.current || done.current) return;
    try { localStorage.setItem(localKey(activityId), JSON.stringify(latest.current())); } catch { /* sin almacenamiento */ }
  }, [activityId, objective, context, inPerson, attendees, rows]);
  // Si no se pudo guardar, se reintenta al volver la señal y, por si el aviso no llega, cada 20 s.
  useEffect(() => {
    const again = () => { if (dirty.current) setRetry((n) => n + 1); };
    window.addEventListener("online", again);
    const timer = saved === "error" ? setTimeout(again, 20_000) : undefined;
    return () => { window.removeEventListener("online", again); clearTimeout(timer); };
  }, [saved, retry]);
  useEffect(() => {
    const flush = () => { if (dirty.current && !done.current) void saveMinutesDraft(activityId, latest.current()); };
    window.addEventListener("pagehide", flush);
    return () => { window.removeEventListener("pagehide", flush); flush(); };
  }, [activityId]);

  const setRow = (i: number, patch: Partial<Row>) => { touch(); setRows((prev) => withSpare(prev.map((r, k) => (k === i ? { ...r, ...patch } : r)))); };
  const removeRow = (i: number) => { touch(); setRows((prev) => withSpare(prev.filter((_, k) => k !== i))); };

  const filled = rows.filter((r) => r.description.trim());
  const missingDate = filled.some((r) => !r.due_date);
  const finish = () => {
    if (!objective.trim()) { setError("Escribe el objetivo de la reunión antes de terminarla."); document.getElementById("acta-objetivo")?.focus(); return; }
    if (missingDate) { setError("Cada compromiso necesita su fecha."); return; }
    setError(null);
    startFinish(async () => {
      done.current = true;
      const result = await finishMeeting(activityId, draft()).catch(() => ({ message: "No se pudo terminar: no hay señal. Lo escrito quedó guardado en este equipo; termina la reunión cuando vuelva la señal." }));
      if ("ok" in result && result.ok) { try { localStorage.removeItem(localKey(activityId)); } catch { /* sin almacenamiento */ } router.replace(`/actividades/${activityId}/acta`); router.refresh(); }
      else { done.current = false; setError(result.message ?? "No se pudo terminar la reunión."); }
    });
  };

  return (
    <div className="acta" data-testid="acta-editor">
      {recovered && <Alert tone="info"><span data-testid="acta-recuperado">{t("Recuperamos lo que escribiste en este equipo y que no había alcanzado a guardarse.")}</span></Alert>}
      <section className="card acta-bloque">
        <label className="label" htmlFor="acta-objetivo">{t("Objetivo de la reunión")}</label>
        <textarea id="acta-objetivo" className="textarea acta-texto" rows={2} value={objective} maxLength={2000}
          placeholder={t("Para qué se reunieron")} onChange={(e) => { touch(); setObjective(e.target.value); }} />
        <label className="label mt-3" htmlFor="acta-contexto">{t("Lo que se habló")}</label>
        <textarea id="acta-contexto" className="textarea acta-texto" rows={5} value={context} maxLength={8000}
          placeholder={t("Contexto, observaciones y acuerdos")} onChange={(e) => { touch(); setContext(e.target.value); }} />
      </section>

      {contacts.length > 0 && (
        <section className="card acta-bloque">
          <h2 className="acta-titulo">{t("Quiénes estuvieron")}</h2>
          {/* Con muchos contactos una lista de casillas no termina nunca: se buscan y quedan como fichas. */}
          {attendees.length > 0 && (
            <ul className="acta-fichas" data-testid="acta-asistentes">
              {contacts.filter((c) => attendees.includes(c.id)).map((c) => (
                <li key={c.id} className="acta-ficha">
                  <span className="min-w-0 truncate">{c.name}{c.title ? <span className="text-muted"> · {c.title}</span> : null}</span>
                  <button type="button" aria-label={`${t("Quitar")} ${c.name}`} onClick={() => { touch(); setAttendees((prev) => prev.filter((id) => id !== c.id)); }}><X size={14} /></button>
                </li>
              ))}
            </ul>
          )}
          <SearchPick label={t("Agregar asistente")} placeholder="Buscar contacto por nombre o cargo" emptyText={attendees.length === contacts.length ? "Ya están todos los contactos de la cuenta" : "Sin resultados"}
            testId="acta-buscar-asistente"
            options={contacts.filter((c) => !attendees.includes(c.id)).map((c) => ({ id: c.id, label: c.name, sub: c.title }))}
            onPick={(o) => { touch(); setAttendees((prev) => [...prev, o.id]); }} />
        </section>
      )}

      <section className="card acta-bloque">
        <h2 className="acta-titulo">{t("Compromisos")}</h2>
        <p className="acta-ayuda">{t("Los nuestros nacen como tareas al terminar. Los del cliente quedan en el acta con su fecha.")}</p>
        <ol className="acta-compromisos">
          {rows.map((row, i) => {
            const has = Boolean(row.description.trim());
            return (
              <li key={i} className="acta-compromiso" data-testid="acta-compromiso">
                <input className="input acta-que" value={row.description} maxLength={500} aria-label={`${t("Compromiso")} ${i + 1}`}
                  placeholder={t(i === 0 ? "Qué se va a hacer" : "Otro compromiso")} onChange={(e) => setRow(i, { description: e.target.value })} />
                {has && (
                  <div className="acta-detalle">
                    <input type="date" className={`input ${row.due_date ? "" : "acta-falta"}`} value={row.due_date} min={today}
                      aria-label={t("Fecha de compromiso")} onChange={(e) => setRow(i, { due_date: e.target.value })} />
                    <select className="select" aria-label={t("Responsable")}
                      value={row.responsible === "customer" ? "customer" : row.assignee_id ?? me}
                      onChange={(e) => setRow(i, e.target.value === "customer" ? { responsible: "customer", assignee_id: null } : { responsible: "us", assignee_id: e.target.value === me ? null : e.target.value })}>
                      <option value={me}>{t("Yo")}</option>
                      <option value="customer">{t("El cliente")}</option>
                      {users.filter((u) => u.id !== me).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                    </select>
                    {opportunities.length > 0 && (
                      <SearchPick label={t("Obra")} placeholder="Buscar obra" testId="acta-obra"
                        value={row.opportunity_id ? { id: row.opportunity_id, label: opportunities.find((o) => o.id === row.opportunity_id)?.name ?? "" } : { id: "", label: t("Toda la cuenta") }}
                        options={[{ id: "", label: t("Toda la cuenta") }, ...opportunities.map((o) => ({ id: o.id, label: o.name }))]}
                        onPick={(o) => setRow(i, { opportunity_id: o.id || null })} />
                    )}
                    <button type="button" className="btn btn-ghost acta-quitar" aria-label={t("Quitar compromiso")} onClick={() => removeRow(i)}><Trash2 size={16} /></button>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </section>

      {error && <Alert tone="error">{t(error)}</Alert>}

      <div className="acta-pie">
        <label className="casilla-toque">
          <input type="checkbox" checked={inPerson} data-testid="acta-presencial" onChange={(e) => { touch(); setInPerson(e.target.checked); }} />
          <span>{t("Fue presencial: registrar también la visita")}</span>
        </label>
        <span className="acta-guardado" role="status" data-testid="acta-guardado">
          {saved === "saving" ? t("Guardando…") : saved === "saved" ? <><Check size={14} /> {t("Guardado")}</> : saved === "error" ? <><CloudOff size={14} /> {t("Sin señal: quedó en este equipo y se envía al volver")}</> : recovered && saved === "idle" ? <><Smartphone size={14} /> {t("Guardado en este equipo")}</> : null}
        </span>
        <button type="button" className="btn btn-primary" disabled={finishing} data-testid="acta-terminar" onClick={finish}>
          <Flag size={16} /> {t(finishing ? "Terminando…" : "Terminar reunión")}
        </button>
      </div>
    </div>
  );
}
