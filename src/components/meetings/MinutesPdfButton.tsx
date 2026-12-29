"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { FileDown, Share2 } from "lucide-react";
import { Tr } from "@/components/ui/Tr";

// El acta en PDF para enviársela al cliente. En el iPhone con el CRM instalado se comparte como archivo (WhatsApp,
// correo, Archivos…), igual que la cotización; en los demás equipos se abre en otra pestaña para guardarla o imprimirla.
const noop = () => () => undefined;
const sharesFiles = () =>
  (navigator as Navigator & { standalone?: boolean }).standalone === true &&
  typeof navigator.share === "function" &&
  typeof navigator.canShare === "function";

/** `hasContext`: el acta tiene «Lo que se habló»; el asesor decide si va en el PDF (por defecto no: puede traer notas internas). */
export function MinutesPdfButton({ pdfUrl: baseUrl, fileName, hasContext }: { pdfUrl: string; fileName: string; hasContext: boolean }) {
  const [withContext, setWithContext] = useState(false);
  const pdfUrl = withContext ? `${baseUrl}?contexto=1` : baseUrl;
  const share = useSyncExternalStore(noop, sharesFiles, () => false);
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState<"load" | "share" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const choice = hasContext ? (
    <label className="casilla-toque acta-pdf-opcion">
      <input type="checkbox" checked={withContext} data-testid="acta-pdf-contexto" onChange={(e) => { setFile(null); setProblem(null); setWithContext(e.target.checked); }} />
      <span><Tr>Incluir «Lo que se habló» en el PDF</Tr></span>
    </label>
  ) : null;

  // El PDF se pide al abrir y no al tocar: iOS solo deja compartir justo después del toque.
  useEffect(() => {
    if (!share) return;
    const controller = new AbortController();
    fetch(pdfUrl, { signal: controller.signal, cache: "no-store" })
      .then(async (res) => {
        if (!res.ok || !res.headers.get("content-type")?.startsWith("application/pdf")) throw new Error("pdf");
        setFile(new File([await res.blob()], fileName, { type: "application/pdf" }));
      })
      .catch(() => { if (!controller.signal.aborted) setProblem("load"); });
    return () => controller.abort();
  }, [share, pdfUrl, fileName, attempt]);

  if (!share) {
    return <>{choice}<a href={pdfUrl} target="_blank" rel="noopener" className="btn" data-testid="acta-pdf"><FileDown size={15} /> <Tr>Acta en PDF</Tr></a></>;
  }
  async function onClick() {
    if (problem === "load") { setProblem(null); setAttempt((n) => n + 1); return; }
    if (!file) return;
    try {
      if (!navigator.canShare({ files: [file] })) throw new Error("share");
      setProblem(null);
      await navigator.share({ files: [file] });
    } catch (error) {
      if ((error as { name?: string } | null)?.name !== "AbortError") setProblem("share");
    }
  }
  const preparing = !file && problem !== "load";
  return (
    <>
      {choice}
      {problem && <p role="status" className="text-sm text-[var(--ink-700)]"><Tr>{problem === "load" ? "No se pudo preparar el PDF. Toca el botón para reintentar." : "No se pudo compartir el PDF. Vuelve a intentarlo."}</Tr></p>}
      <button type="button" className="btn" onClick={onClick} disabled={preparing} aria-busy={preparing || undefined} data-testid="acta-pdf">
        <Share2 size={15} /> <Tr>{preparing ? "Preparando el PDF…" : "Compartir acta en PDF"}</Tr>
      </button>
    </>
  );
}
