"use client";

import { IntentLink } from "@/components/ui/IntentLink";
import { LinkPending } from "@/components/ui/LinkPending";
import { useOptimistic, useState, useTransition } from "react";
import { CalendarDays, ChevronDown, GripVertical, ChevronRight } from "lucide-react";
import { moveOpportunityStage, winOpportunityParts } from "@/lib/records/actions";
import type { StageRow } from "@/lib/records/data";
import { formatCompactCurrency, formatCurrency, todayISO } from "@/lib/format";
import { LossDialog } from "./LossDialog";
import { WinDialog, type WinChoice } from "./WinDialog";

import { Tr } from "@/components/ui/Tr";
import { Fmt } from "@/components/ui/Fmt";
import { useValueLabel } from "@/lib/i18n/client";
export type KanbanCard = {
  id: string;
  name: string;
  amount: number;
  close_date: string;
  stage_id: string;
  probability: number;
  account: { id: string; name: string } | null;
  owner: { full_name: string; email: string } | null;
  canEdit: boolean;
};

export function Kanban({ stages, cards: initial, lossReasons }: { stages: StageRow[]; cards: KanbanCard[]; lossReasons?: string[] }) {
  const [pending, start] = useTransition();
  const valueLabel = useValueLabel();
  const [cards, moveCard] = useOptimistic(initial, (state, { id, stageId }: { id: string; stageId: string }) =>
    state.map((c) => (c.id === id ? { ...c, stage_id: stageId } : c)),
  );
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingLoss, setPendingLoss] = useState<{ id: string; stageId: string } | null>(null);
  const [pendingWin, setPendingWin] = useState<{ id: string; stageId: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Celular: las etapas son una lista y cada una se despliega al tocarla. En computador siempre están abiertas.
  const [openStages, setOpenStages] = useState<Set<string>>(new Set());
  const toggleStage = (id: string) => setOpenStages((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const today = todayISO();

  const doMove = (id: string, stageId: string, lossReason?: string) => {
    const card = cards.find((c) => c.id === id);
    if (!card || card.stage_id === stageId) return;
    setError(null);
    start(async () => {
      moveCard({ id, stageId });
      const res = await moveOpportunityStage(id, stageId, lossReason);
      if (res.message) setError(res.message);
    });
  };

  const requestMove = (id: string, stageId: string) => {
    const stage = stages.find((s) => s.id === stageId);
    const card = cards.find((c) => c.id === id);
    if (!card || card.stage_id === stageId) return;
    if (stage?.category === "lost") setPendingLoss({ id, stageId });
    else if (stage?.category === "won") setPendingWin({ id, stageId });
    else doMove(id, stageId);
  };

  // Ganar con cotizaciones abiertas es decir cuáles se ganaron; sin ellas, mover a la etapa ganada.
  const win = ({ quoteIds, all }: WinChoice) => {
    const p = pendingWin!;
    setPendingWin(null);
    if (quoteIds.length === 0) return doMove(p.id, p.stageId);
    setError(null);
    setNotice(null);
    start(async () => {
      if (all) moveCard({ id: p.id, stageId: p.stageId });
      const res = await winOpportunityParts(p.id, quoteIds);
      if (res.message) setError(res.message);
      else if (res.partial) setNotice("Lo ganado quedó en su propia oportunidad ganada. La original sigue abierta con lo que falta.");
    });
  };

  return (
    <div>
      {error && <p className="mb-2 rounded-lg bg-danger-soft px-3 py-2 text-sm font-semibold text-danger">{error}</p>}
      {notice && <p className="mb-2 rounded-lg bg-surface-3 px-3 py-2 text-sm" role="status"><Tr>{notice}</Tr></p>}
      <div className="flex gap-3 overflow-x-auto pb-3 max-md:flex-col max-md:gap-2 max-md:overflow-visible" aria-busy={pending}>
        {stages.map((stage) => {
          const column = cards.filter((c) => c.stage_id === stage.id);
          const total = column.reduce((s, c) => s + Number(c.amount), 0);
          const closedTone = stage.category === "won" ? "bg-success" : stage.category === "lost" ? "bg-danger" : "";
          return (
            <section
              key={stage.id}
              aria-label={valueLabel(stage.name)}
              onDragOver={(e) => { e.preventDefault(); setOver(stage.id); }}
              onDragLeave={() => setOver((o) => (o === stage.id ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                const id = e.dataTransfer.getData("text/plain") || dragId;
                setOver(null);
                setDragId(null);
                if (id) requestMove(id, stage.id);
              }}
              className={`kanban-column flex w-72 flex-none flex-col rounded-xl border max-md:w-full ${over === stage.id ? "ring-2 ring-[var(--brand)]" : ""}`}
            >
              <header className="relative px-3 pb-2 pt-2.5 max-md:pb-3 max-md:pr-10">
                <button type="button" className="absolute inset-0 md:hidden" aria-expanded={openStages.has(stage.id)} aria-controls={`etapa-${stage.id}`}
                  aria-label={valueLabel(stage.name)} onClick={() => toggleStage(stage.id)} />
                <ChevronDown size={18} aria-hidden="true" className={`absolute right-3 top-1/2 -translate-y-1/2 text-muted transition-transform md:hidden ${openStages.has(stage.id) ? "rotate-180" : ""}`} />
                <span
                  aria-hidden="true"
                  className={`mb-2 block h-[3px] rounded-full ${closedTone}`}
                  style={stage.category === "open" ? { background: stage.color } : undefined}
                />
                <div className="flex items-center justify-between gap-2">
                  <h2 className="truncate text-sm font-medium">{valueLabel(stage.name)}</h2>
                  <span className="badge">{column.length}</span>
                </div>
                <p className="num text-xs font-semibold text-muted">{formatCompactCurrency(total)} · {stage.probability}%</p>
              </header>
              <ul id={`etapa-${stage.id}`} className={`kanban-lista flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2 ${openStages.has(stage.id) ? "" : "max-md:hidden"}`}>
                {column.map((card) => {
                  const late = stage.category === "open" && card.close_date < today;
                  return (
                    <li
                      key={card.id}
                      draggable={card.canEdit}
                      onDragStart={(e) => { e.dataTransfer.setData("text/plain", card.id); e.dataTransfer.effectAllowed = "move"; setDragId(card.id); }}
                      onDragEnd={() => setDragId(null)}
                      className={`card group relative p-3 ${card.canEdit ? "cursor-grab active:cursor-grabbing" : ""} ${dragId === card.id ? "opacity-50" : ""}`}
                    >
                      {card.canEdit && <GripVertical size={14} className="absolute right-1.5 top-3 text-muted opacity-0 group-hover:opacity-100 max-md:hidden" />}
                      <ChevronRight size={18} aria-hidden className="absolute right-2.5 top-3 text-muted md:hidden" />
                      {/* En el celular toda la tarjeta abre la oportunidad: el enlace se estira sobre ella. */}
                      <IntentLink href={`/oportunidades/${card.id}`} className={`link kanban-nombre block text-sm leading-snug max-md:text-[0.95rem] max-md:pr-7 max-md:after:absolute max-md:after:inset-0 max-md:after:rounded-[inherit] ${card.canEdit ? "pr-3" : ""}`}>{card.name}<LinkPending /></IntentLink>
                      {card.account && <p className="mt-1 truncate text-xs text-muted">{card.account.name}</p>}
                      <div className="mt-2 flex items-center justify-between gap-2 text-xs">
                        <span className="num font-semibold" title={formatCurrency(card.amount)}>{formatCompactCurrency(card.amount)}</span>
                        <span className={`inline-flex items-center gap-1 ${late ? "font-semibold text-danger" : "text-muted"}`}>
                          <CalendarDays size={12} /> <Fmt date={card.close_date} />
                          <span className="min-w-0 truncate font-normal text-muted md:hidden"> · {card.owner?.full_name || card.owner?.email}</span>
                        </span>
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate text-[0.7rem] text-muted max-md:hidden">{card.owner?.full_name || card.owner?.email}</span>
                        {card.canEdit && (
                          <label className="kanban-etapa">
                            <span aria-hidden className="md:hidden"><Tr>Etapa</Tr></span>
                            <select
                              aria-label="Mover a etapa"
                              className="select select-compact flex-none"
                              value={card.stage_id}
                              onChange={(e) => requestMove(card.id, e.target.value)}
                            >
                              {stages.map((s) => <option key={s.id} value={s.id}>{valueLabel(s.name)}</option>)}
                            </select>
                          </label>
                        )}
                      </div>
                    </li>
                  );
                })}
                {column.length === 0 && <li className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-xs text-muted"><span className="max-md:hidden"><Tr>Arrastra aquí</Tr></span><span className="md:hidden"><Tr>Sin oportunidades en esta etapa</Tr></span></li>}
              </ul>
            </section>
          );
        })}
      </div>
      <WinDialog opportunityId={pendingWin?.id ?? null} onCancel={() => setPendingWin(null)} onConfirm={win} />
      <LossDialog
        reasons={lossReasons}
        open={pendingLoss !== null}
        onCancel={() => setPendingLoss(null)}
        onConfirm={(reason) => {
          const p = pendingLoss!;
          setPendingLoss(null);
          doMove(p.id, p.stageId, reason);
        }}
      />
    </div>
  );
}
