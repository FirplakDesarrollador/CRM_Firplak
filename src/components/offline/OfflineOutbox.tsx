"use client";

import { useContext, useState } from "react";
import { Building2, ExternalLink, FileText, LogIn, Pencil, Play, RotateCw, Send, Trash2 } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { ACTIVITY_ICONS } from "@/components/ui/icons";
import { formatCurrency, formatDate, formatDateTime, plural } from "@/lib/format";
import { useLocale, useT, useValueLabel } from "@/lib/i18n/client";
import { ACTIVITY_TYPES } from "@/lib/objects/picklists";
import { isMinutesDraft, outboxQuoteTotals, quoteNumber, startMinutes, unsent } from "@/lib/offline/outbox";
import { removeOutbox, requestSend, updateOutbox } from "@/lib/offline/store";
import { syncOutbox } from "@/lib/offline/sync";
import type { OutboxItem, OutboxStatus } from "@/lib/offline/types";
import { ActivityActions } from "./activityActions";
import { EmptyRow, Section, TYPE_TONE } from "./parts";
import { FORM_OF, go } from "./route";

// La bandeja de salida: lo que se creó sin señal y su estado (pendiente, enviado o rechazado por el CRM).

const STATUS: Record<OutboxStatus, { label: string; cls: string }> = {
  pending: { label: "Pendiente", cls: "badge-warning" },
  sent: { label: "Enviado", cls: "badge-success" },
  rejected: { label: "Rechazado", cls: "badge-danger" },
};

export function StatusBadge({ status }: { status: OutboxStatus }) {
  const t = useT();
  return <span className={`badge ${STATUS[status].cls}`}>{t(STATUS[status].label)}</span>;
}

/** Marca de un registro que todavía no está en el CRM. Lo ya enviado no lleva marca. */
export function UnsentBadge({ item }: { item: OutboxItem | undefined }) {
  const t = useT();
  if (!item || item.status === "sent") return null;
  return item.status === "rejected" ? <StatusBadge status="rejected" /> : <span className="badge badge-warning">{t("Sin enviar")}</span>;
}

const edit = (item: OutboxItem) => go({ f: FORM_OF[item.kind], e: item.id }, true);

/** Cuándo es la actividad, tal como la escribió la persona (las horas son de Colombia). */
function useWhen() {
  const t = useT();
  const locale = useLocale();
  return (item: OutboxItem) => {
    const { start_at: start, due_date: due } = item.values;
    if (start) return formatDateTime(`${start.length === 16 ? `${start}:00` : start}-05:00`, locale);
    if (due) return formatDate(due, locale);
    return `${t("Registrada")} ${formatDateTime(new Date(item.createdAt).toISOString(), locale)}`;
  };
}

/** Actividades registradas sin señal, para verlas en la agenda y en la ficha del cliente. */
export function LocalActivityList({ items, names, showClient = true }: { items: OutboxItem[]; names: Map<string, string>; showClient?: boolean }) {
  const t = useT();
  const when = useWhen();
  const { userId, minutes, downloaded } = useContext(ActivityActions);
  // La reunión registrada aquí también puede llevar su acta; si aún no llega al CRM, el acta sale después de ella.
  const startMeeting = async (item: OutboxItem) => {
    if (!userId) return;
    const meeting = { id: item.id, subject: item.title, account_id: item.values.account_id ?? null, opportunity_id: item.values.opportunity_id ?? null };
    try {
      go({ f: "acta", e: await startMinutes(userId, meeting, item.status === "sent" ? null : item.id) }, true);
    } catch { /* sin espacio en el dispositivo: no se abre el acta */ }
  };
  return (
    <ul className="divide-y divide-[var(--border)]">
      {items.map((item) => {
        const type = item.values.activity_type ?? "task";
        const acta = type === "meeting" && !downloaded.has(item.id) ? minutes.get(item.id) : undefined;
        const unsentActa = acta && acta.status !== "sent" ? acta : undefined;
        const Icon = ACTIVITY_ICONS[type as keyof typeof ACTIVITY_ICONS];
        const client = showClient && item.values.account_id ? names.get(item.values.account_id) : null;
        const opportunity = item.values.opportunity_id ? names.get(item.values.opportunity_id) : null;
        return (
          <li key={item.id} className="flex items-start gap-3 px-4 py-3">
            <span className={`mt-0.5 flex h-8 w-8 flex-none items-center justify-center rounded-full ${TYPE_TONE[type] ?? TYPE_TONE.note}`}>
              {Icon && <Icon size={15} aria-hidden="true" />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-semibold [overflow-wrap:anywhere]">{item.title}</p>
              <p className="mt-0.5 text-xs text-muted">{t(ACTIVITY_TYPES[type as keyof typeof ACTIVITY_TYPES] ?? type)} · {when(item)}</p>
              {item.values.description && <p className="mt-1 line-clamp-2 text-sm text-ink-2">{item.values.description}</p>}
              {(client || opportunity) && <p className="mt-1 text-xs text-muted">{[client, opportunity].filter(Boolean).join(" · ")}</p>}
              {type === "meeting" && userId && item.status !== "rejected" && !acta && !downloaded.has(item.id) && (
                <button type="button" className="btn btn-sm btn-primary mt-2" onClick={() => void startMeeting(item)} aria-label={`${t("Iniciar reunión")}: ${item.title}`}>
                  <Play size={13} aria-hidden="true" /> {t("Iniciar reunión")}
                </button>
              )}
              {unsentActa && (
                <button type="button" className="btn btn-sm mt-2" onClick={() => edit(unsentActa)} aria-label={`${t(isMinutesDraft(unsentActa) ? "Seguir con el acta" : "Editar acta")}: ${item.title}`}>
                  <FileText size={13} aria-hidden="true" /> {t(isMinutesDraft(unsentActa) ? "Seguir con el acta" : "Editar acta")}
                </button>
              )}
              {acta && !unsentActa && <p className="mt-1 text-xs text-muted">{t("Acta enviada al CRM.")}</p>}
            </div>
            <div className="flex flex-none flex-col items-end gap-1.5">
              <StatusBadge status={item.status} />
              {item.status !== "sent" && (
                <button type="button" className="link text-xs" onClick={() => edit(item)} aria-label={`${t("Editar")}: ${item.title}`}>{t("Editar")}</button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Row({ item, items, names, online }: { item: OutboxItem; items: OutboxItem[]; names: Map<string, string>; online: boolean }) {
  const t = useT();
  const label = useValueLabel();
  const when = useWhen();
  const [confirming, setConfirming] = useState(false);
  const type = item.values.activity_type ?? "task";
  const draft = isMinutesDraft(item);
  const Icon = item.kind === "account" ? Building2 : item.kind === "quote" ? FileText : item.kind === "minutes" ? ACTIVITY_ICONS.meeting : ACTIVITY_ICONS[type as keyof typeof ACTIVITY_ICONS];
  const tone = item.kind === "account" ? "bg-brand-soft text-brand" : item.kind === "quote" ? "bg-accent-soft text-accent" : item.kind === "minutes" ? TYPE_TONE.meeting ?? TYPE_TONE.note : TYPE_TONE[type] ?? TYPE_TONE.note;
  const client = item.values.account_id ? names.get(item.values.account_id) : null;
  const detail = item.kind === "account"
    ? [t("Cliente nuevo"), item.values.industry ? label(item.values.industry) : null]
    : item.kind === "quote"
      ? [`${t("Cotización")} ${quoteNumber(item)}`, client, formatCurrency(outboxQuoteTotals(item).total, item.currency ?? "COP")]
      : item.kind === "minutes"
        // El acta de una reunión: en curso no se envía; terminada, completa la reunión y crea las tareas.
        ? [t(draft ? "Acta en curso: se envía al terminar la reunión" : "Acta de reunión"), client,
          !draft && item.minutes ? `${item.minutes.commitments.length} ${t(plural(item.minutes.commitments.length, "compromiso", "compromisos"))}` : null]
      : item.kind === "change"
        // Un cambio a una actividad del CRM: qué se pidió, no cuándo se registró.
        ? [
          item.values.complete === "true" ? t("Completar") : null,
          item.values.start_at || item.values.due_date ? `${t("Reprogramar para")} ${when(item)}` : null,
          client,
        ]
        : [t(ACTIVITY_TYPES[type as keyof typeof ACTIVITY_TYPES] ?? type), client, item.values.opportunity_id ? names.get(item.values.opportunity_id) : null, when(item)];
  const parent = item.dependsOn ? items.find((other) => other.id === item.dependsOn && other.status !== "sent") : undefined;
  const children = item.kind === "account" ? items.filter((other) => other.dependsOn === item.id && other.status !== "sent").length : 0;

  const retry = async (patch: Partial<OutboxItem>) => {
    await updateOutbox(item.id, { status: "pending", reason: null, errors: undefined, duplicates: undefined, ...patch });
    requestSend();
  };

  return (
    <li className="px-4 py-3">
      <div className="flex items-start gap-3">
        <span className={`mt-0.5 flex h-8 w-8 flex-none items-center justify-center rounded-full ${tone}`}>
          {Icon && <Icon size={15} aria-hidden="true" />}
        </span>
        <div className="min-w-0 flex-1">
          {item.kind === "quote" ? (
            <button type="button" className="link text-left font-semibold [overflow-wrap:anywhere]" onClick={() => go({ q: item.id }, true)} aria-label={`${t("Ver cotización")}: ${item.title}`}>
              {item.title}
            </button>
          ) : (
            <p className="font-semibold [overflow-wrap:anywhere]">{item.title}</p>
          )}
          <p className="mt-0.5 text-xs text-muted">{detail.filter(Boolean).join(" · ")}</p>
        </div>
        {draft ? <span className="badge badge-info">{t("En curso")}</span> : <StatusBadge status={item.status} />}
      </div>

      {item.status === "rejected" && (
        <div className="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          <p className="font-medium">{t(item.reason ?? "El CRM no aceptó el registro.")}</p>
          {item.errors?.map((error) => <p key={error.field}>{t(error.label)}: {t(error.message)}</p>)}
          {item.duplicates && item.duplicates.length > 0 && (
            <p>{t("Ya existe en el CRM")}: {item.duplicates.map((d) => d.label).join(", ")}</p>
          )}
        </div>
      )}
      {item.status === "pending" && parent && !draft && (
        <p className="mt-2 text-xs text-muted">
          {parent.kind === "account"
            ? <>{t(parent.status === "rejected" ? "Se enviará cuando se corrija y se envíe el cliente" : "Se enviará después del cliente")} «{parent.title}».</>
            : t(parent.status === "rejected" ? "Se enviará cuando se corrija y se envíe la reunión." : "Se enviará después de la reunión.")}
        </p>
      )}

      {item.status !== "sent" && !confirming && (
        <div className="mt-2.5 flex flex-wrap gap-2">
          {item.kind !== "change" && (
            <button type="button" className="btn btn-sm" onClick={() => edit(item)}><Pencil size={13} aria-hidden="true" /> {t(draft ? "Seguir con el acta" : item.status === "rejected" ? "Corregir" : "Editar")}</button>
          )}
          {item.status === "rejected" && item.duplicates && item.duplicates.length > 0 && (
            <button type="button" className="btn btn-sm" onClick={() => void retry({ ignoreDuplicates: true })}><Send size={13} aria-hidden="true" /> {t("Enviar de todas formas")}</button>
          )}
          {item.status === "rejected" && !item.duplicates?.length && !item.errors?.length && (
            <button type="button" className="btn btn-sm" onClick={() => void retry({})}><RotateCw size={13} aria-hidden="true" /> {t("Reintentar")}</button>
          )}
          <button type="button" className="btn btn-sm btn-ghost text-danger" onClick={() => setConfirming(true)}><Trash2 size={13} aria-hidden="true" /> {t("Descartar")}</button>
        </div>
      )}
      {confirming && (
        <div className="mt-2.5 rounded-lg bg-surface-2 px-3 py-2.5" role="group" aria-label={t("Descartar")}>
          <p className="text-sm font-medium">{t("¿Descartar este registro? No se enviará al CRM.")}</p>
          {children > 0 && (
            <p className="mt-0.5 text-sm text-muted">
              {t("También se descartará lo registrado para este cliente")}: {children} {t(plural(children, "registro", "registros"))}.
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn btn-sm btn-danger" onClick={() => void removeOutbox(item.id)}>{t("Sí, descartar")}</button>
            <button type="button" className="btn btn-sm" onClick={() => setConfirming(false)}>{t("Cancelar")}</button>
          </div>
        </div>
      )}
      {item.status === "sent" && item.kind === "minutes" && online && (
        <a className="link mt-2 inline-flex items-center gap-1 text-xs" href={`/actividades/${item.values.activity_id}/acta`}><ExternalLink size={12} aria-hidden="true" /> {t("Ver el acta en el CRM")}</a>
      )}
      {item.status === "sent" && item.kind !== "activity" && item.kind !== "change" && item.kind !== "minutes" && online && (
        <a className="link mt-2 inline-flex items-center gap-1 text-xs" href={`/${item.kind === "quote" ? "cotizaciones" : "cuentas"}/${item.id}`}><ExternalLink size={12} aria-hidden="true" /> {t("Ver en el CRM")}</a>
      )}
      {item.status === "sent" && item.kind === "quote" && (item.result?.changed.length ?? 0) > 0 && (
        <p className="mt-1 text-xs text-warning">{t("Cambió el precio de lista de algunos productos: se respetó lo cotizado.")}</p>
      )}
    </li>
  );
}

export function OfflineOutbox({ items, names, online, sessionUserId }: {
  items: OutboxItem[];
  /** Nombres de los clientes, descargados o creados aquí. */
  names: Map<string, string>;
  online: boolean;
  /** Quien tiene la sesión, confirmado por el servidor. Sin eso no se puede enviar. */
  sessionUserId: string | null;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const waiting = unsent(items);
  // Un acta en curso no está por enviar: sale cuando se termine la reunión.
  const drafts = items.filter(isMinutesDraft);
  const pending = items.filter((item) => item.status === "pending" && !isMinutesDraft(item));
  const rejected = items.filter((item) => item.status === "rejected");
  const sent = items.filter((item) => item.status === "sent").sort((a, b) => (b.sentAt ?? 0) - (a.sentAt ?? 0));

  const send = async () => {
    if (!sessionUserId) return;
    setBusy(true);
    try {
      const result = await syncOutbox(sessionUserId);
      setSignedOut(result.signedOut);
    } finally {
      setBusy(false);
    }
  };

  const group = (title: string, list: OutboxItem[]) => list.length > 0 && (
    <Section title={title} count={list.length}>
      <ul className="divide-y divide-[var(--border)]">
        {list.map((item) => <Row key={item.id} item={item} items={items} names={names} online={online} />)}
      </ul>
    </Section>
  );

  return (
    <>
      <section className="card flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
        <div className="min-w-0 flex-1 basis-56">
          <p className="font-semibold">
            {waiting.length > 0
              ? `${waiting.length} ${t(plural(waiting.length, "registro sin enviar", "registros sin enviar"))}`
              : t(items.length > 0 ? "Todo está enviado." : "No hay nada por enviar.")}
          </p>
          <p className="mt-0.5 text-sm text-muted">
            {!online
              ? t("Sin señal: se enviarán solos cuando vuelva la conexión.")
              : t("Lo que creas sin señal se envía solo al CRM cuando hay conexión.")}
          </p>
        </div>
        {pending.length > 0 && (
          <button type="button" className="btn btn-primary" onClick={() => void send()} disabled={busy || !online || !sessionUserId}>
            <Send size={15} aria-hidden="true" /> {busy ? t("Enviando…") : t("Enviar ahora")}
          </button>
        )}
      </section>
      {signedOut && (
        <>
          <Alert tone="warning">{t("Tu sesión se cerró. Inicia sesión para enviar lo pendiente: sigue guardado en este dispositivo.")}</Alert>
          <a href="/login" className="btn btn-primary self-start"><LogIn size={15} aria-hidden="true" /> {t("Iniciar sesión")}</a>
        </>
      )}
      {group(t("Rechazados"), rejected)}
      {group(t("Reuniones en curso"), drafts)}
      {group(t("Por enviar"), pending)}
      {group(t("Enviados"), sent)}
      {items.length === 0 && (
        <section className="card">
          <ul><EmptyRow>{t("Aquí verás los clientes, las actividades y las cotizaciones que crees sin señal, y si ya llegaron al CRM.")}</EmptyRow></ul>
        </section>
      )}
    </>
  );
}
