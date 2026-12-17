import { OpeningNotice } from "@/components/shell/SaveFeedback";

/**
 * Lo que se ve al instante al abrir una ficha (o su formulario) mientras llegan los datos: la silueta de la
 * cabecera, las pestañas y el contenido. Sin esto la lista se quedaba quieta hasta que la ficha estaba lista.
 */
export function RecordLoading() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Cargando" data-testid="ficha-cargando">
      <OpeningNotice />
      <div className="card space-y-4 p-4">
        <div className="flex items-center gap-3">
          <div className="skeleton size-10 flex-none rounded-lg" />
          <div className="skeleton h-7 w-2/3 max-w-80" />
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <div className="skeleton h-10" /><div className="skeleton h-10" /><div className="skeleton h-10" /><div className="skeleton h-10" />
        </div>
      </div>
      <div className="skeleton h-11 w-full" />
      <div className="skeleton h-72 w-full" />
    </div>
  );
}
