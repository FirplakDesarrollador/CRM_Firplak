import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Trash2 } from "lucide-react";
import { ActionForm, ConfirmSubmit } from "@/components/ui/ActionForm";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { Tr } from "@/components/ui/Tr";
import { createClient } from "@/lib/supabase/server";
import { canSystem } from "@/lib/permissions";
import { requireUser } from "@/lib/session";
import { deleteGlossaryTerm, saveGlossaryTerm } from "../actions";

export const metadata: Metadata = { title: "Glosario de productos" };

/**
 * Glosario de productos: con él la base arma el nombre en inglés de cada producto y reconoce su color. Arriba
 * van las palabras de los productos que todavía no están en el glosario (quedan en español en el nombre en inglés).
 */
export default async function ProductGlossaryPage() {
  const me = await requireUser();
  if (!canSystem(me.access, "customize")) redirect("/configuracion");
  const supabase = await createClient();
  const [{ data: terms }, { data: pending }] = await Promise.all([
    supabase.from("product_glossary").select("term, english, is_color").order("term"),
    supabase.rpc("product_glossary_pending"),
  ]);
  return (
    <>
      <div>
        <h1 className="text-xl font-medium"><Tr>Glosario de productos</Tr></h1>
        <p className="text-sm text-muted">
          <Tr>Con este glosario el CRM arma el nombre en inglés de cada producto, palabra por palabra, y reconoce su color. Los nombres de modelo se escriben igual en inglés. Al guardar un cambio se rehacen los nombres en inglés que nadie ha escrito a mano.</Tr>
        </p>
      </div>
      <section className="card" data-testid="glosario-pendientes">
        <div className="card-header flex-wrap gap-2">
          <h2 className="card-title"><Tr>Palabras sin traducir</Tr></h2>
          <p className="text-xs text-muted"><Tr>Están en los nombres de los productos y no en el glosario: hoy quedan en español.</Tr></p>
        </div>
        {(pending ?? []).length === 0 ? <p className="p-4 text-sm text-muted"><Tr>Todas las palabras de los productos están en el glosario.</Tr></p> : (
          <ul className="divide-y divide-[var(--border)]">
            {(pending ?? []).map((w) => (
              <li key={w.word} className="px-4 py-2" data-testid="palabra-pendiente">
                <ActionForm action={saveGlossaryTerm} className="flex flex-wrap items-center gap-3">
                  <input type="hidden" name="term" value={w.word} />
                  <span className="min-w-32 flex-1 font-medium">{w.word} <span className="text-xs font-normal text-muted">· {w.products} {w.products === 1 ? <Tr>producto</Tr> : <Tr>productos</Tr>}</span></span>
                  <label className="sr-only" htmlFor={`p-${w.word}`}><Tr>En inglés</Tr></label>
                  <input id={`p-${w.word}`} name="english" className="input h-8 w-44" placeholder="English" required />
                  <label className="flex items-center gap-1 text-xs font-medium"><input type="checkbox" name="is_color" className="accent-[var(--brand)]" /> <Tr>Es color</Tr></label>
                  <SubmitButton className="btn btn-sm" pendingText="…"><Tr>Agregar</Tr></SubmitButton>
                </ActionForm>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card" data-testid="glosario-terminos">
        <div className="card-header flex-wrap gap-2">
          <h2 className="card-title"><Tr>Glosario</Tr></h2>
          <p className="text-xs text-muted">{(terms ?? []).length} <Tr>palabras y frases</Tr></p>
        </div>
        <ActionForm action={saveGlossaryTerm} resetOnSuccess className="flex flex-wrap items-end gap-2 border-b border-line bg-surface-2 p-4">
          <div className="min-w-40 flex-1">
            <label className="label" htmlFor="g-term"><Tr>Palabra o frase en español</Tr></label>
            <input id="g-term" name="term" className="input" required />
          </div>
          <div className="min-w-40 flex-1">
            <label className="label" htmlFor="g-en"><Tr>En inglés</Tr></label>
            <input id="g-en" name="english" className="input" required />
          </div>
          <label className="flex h-10 items-center gap-1 text-sm font-medium"><input type="checkbox" name="is_color" className="accent-[var(--brand)]" /> <Tr>Es color</Tr></label>
          <SubmitButton className="btn btn-primary" pendingText="…"><Tr>Agregar</Tr></SubmitButton>
        </ActionForm>
        <ul className="divide-y divide-[var(--border)]">
          {(terms ?? []).map((g) => (
            <li key={g.term} className="flex flex-wrap items-center gap-3 px-4 py-2" data-testid="termino-del-glosario">
              <span className="min-w-32 flex-1 font-medium">{g.term}</span>
              <ActionForm action={saveGlossaryTerm} className="flex flex-wrap items-center gap-2">
                <input type="hidden" name="term" value={g.term} />
                <label className="sr-only" htmlFor={`e-${g.term}`}><Tr>En inglés</Tr></label>
                <input id={`e-${g.term}`} name="english" className="input h-8 w-44" defaultValue={g.english} required />
                <label className="flex items-center gap-1 text-xs font-medium"><input type="checkbox" name="is_color" defaultChecked={g.is_color} className="accent-[var(--brand)]" /> <Tr>Es color</Tr></label>
                <SubmitButton className="btn btn-sm" pendingText="…"><Tr>Guardar</Tr></SubmitButton>
              </ActionForm>
              <ActionForm action={deleteGlossaryTerm.bind(null, g.term)}>
                <ConfirmSubmit message={`¿Quitar «${g.term}» del glosario? Volverá a quedar en español en los nombres en inglés.`}><Trash2 size={14} /><span className="sr-only"><Tr>Eliminar</Tr></span></ConfirmSubmit>
              </ActionForm>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
