"use client";

import { useOptimistic, useState, useTransition } from "react";
import { Check, Trophy, XCircle } from "lucide-react";
import { moveOpportunityStage, winOpportunityParts } from "@/lib/records/actions";
import type { StageRow } from "@/lib/records/data";
import { LossDialog } from "./LossDialog";
import { WinDialog, type WinChoice } from "./WinDialog";
import { PhaseSheet } from "@/components/records/PhaseSheet";

import { Tr } from "@/components/ui/Tr";
import { useValueLabel } from "@/lib/i18n/client";
/** Ruta de etapas de la oportunidad: clic en una etapa para avanzar o retroceder. */
export function StagePath({ opportunityId, stages, currentStageId, canEdit, lossReasons }: {
  opportunityId: string; stages: StageRow[]; currentStageId: string; canEdit: boolean; lossReasons?: string[];
}) {
  const [pending, start] = useTransition();
  const valueLabel = useValueLabel();
  const [stageId, setStageId] = useOptimistic(currentStageId);
  const [error, setError] = useState<string | null>(null);
  const [askLoss, setAskLoss] = useState<string | null>(null);
  const [askWin, setAskWin] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const open = stages.filter((s) => s.category === "open");
  const won = stages.find((s) => s.category === "won");
  const lost = stages.find((s) => s.category === "lost");
  const current = stages.find((s) => s.id === stageId);
  const currentIndex = open.findIndex((s) => s.id === stageId);
  const closed = current?.category !== "open";

  const move = (id: string, lossReason?: string) => {
    setError(null);
    start(async () => {
      setStageId(id);
      const res = await moveOpportunityStage(opportunityId, id, lossReason);
      if (res.message) setError(res.message);
    });
  };

  // Con cotizaciones abiertas, ganar es decir cuáles se ganaron; sin ellas, pasar a la etapa ganada.
  const win = ({ quoteIds, all }: WinChoice) => {
    setAskWin(false);
    if (!won) return;
    if (quoteIds.length === 0) return move(won.id);
    setError(null);
    setNotice(null);
    start(async () => {
      if (all) setStageId(won.id);
      const res = await winOpportunityParts(opportunityId, quoteIds);
      if (res.message) setError(res.message);
      else if (res.partial) setNotice("Lo ganado quedó en su propia oportunidad ganada. Esta sigue abierta con lo que falta.");
    });
  };

  return (
    <div className="border-t border-line px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        {/* En el celular la ruta horizontal no cabe junto a «Marcar ganada» y «Marcar perdida»: una fila con la etapa
            actual que abre todas las etapas abiertas, con su probabilidad, en una hoja. Desde sm, la ruta de siempre. */}
        <PhaseSheet className="basis-full sm:hidden" title="Etapa" current={stageId} readOnly={!canEdit} busy={pending}
          currentLabel={current ? valueLabel(current.name) : undefined}
          tone={current?.category === "lost" ? "danger" : current?.category === "won" ? "success" : undefined}
          onPick={(id) => move(id)}
          phases={open.map((s, i) => ({
            key: s.id, label: valueLabel(s.name), hint: `${s.probability}%`,
            done: (!closed && i < currentIndex) || (closed && current?.category === "won"),
          }))} />
        <ol className="hidden min-w-0 flex-1 overflow-x-auto rounded-full bg-surface-3 p-1 sm:flex" aria-label="Etapas">
          {open.map((s, i) => {
            const isCurrent = s.id === stageId;
            const isDone = !closed && i < currentIndex;
            return (
              <li key={s.id} className="min-w-28 flex-1">
                <button
                  type="button"
                  disabled={!canEdit || pending || isCurrent}
                  onClick={() => move(s.id)}
                  title={`${valueLabel(s.name)} · ${s.probability}%`}
                  className={`flex h-8 w-full items-center justify-center gap-1 truncate rounded-full px-3 text-xs font-semibold transition ${
                    isCurrent
                      ? "bg-brand text-[var(--brand-contrast)]"
                      : isDone || (closed && current?.category === "won")
                        ? "bg-brand-soft text-brand-strong"
                        : "text-muted hover:bg-surface hover:text-ink"
                  } disabled:cursor-default`}
                >
                  {(isDone || (closed && current?.category === "won")) && <Check size={13} />}
                  <span className="truncate">{valueLabel(s.name)}</span>
                </button>
              </li>
            );
          })}
        </ol>
        {canEdit && (
          <div className="flex basis-full gap-2 sm:basis-auto [&>button]:flex-1 sm:[&>button]:flex-none">
            {/* Cerrada, solo se muestra su resultado: para reabrirla se elige una etapa abierta. */}
            {won && current?.id !== lost?.id && (
              <button type="button" className={`btn btn-sm ${current?.id === won.id ? "btn-primary" : ""}`} disabled={pending || current?.id === won.id}
                onClick={() => setAskWin(true)}>
                <Trophy size={14} /> <Tr>{current?.id === won.id ? "Ganada" : "Marcar ganada"}</Tr>
              </button>
            )}
            {lost && current?.id !== won?.id && (
              <button type="button" className="btn btn-sm btn-danger" disabled={pending || current?.id === lost.id} onClick={() => setAskLoss(lost.id)}>
                <XCircle size={14} /> <Tr>{current?.id === lost.id ? "Perdida" : "Marcar perdida"}</Tr>
              </button>
            )}
          </div>
        )}
      </div>
      {error && <p className="error-text">{error}</p>}
      {notice && <p className="mt-2 text-sm text-muted" role="status"><Tr>{notice}</Tr></p>}
      <WinDialog opportunityId={askWin ? opportunityId : null} onCancel={() => setAskWin(false)} onConfirm={win} />
      <LossDialog
        reasons={lossReasons}
        open={askLoss !== null}
        onCancel={() => setAskLoss(null)}
        onConfirm={(reason) => {
          const id = askLoss!;
          setAskLoss(null);
          move(id, reason);
        }}
      />
    </div>
  );
}
