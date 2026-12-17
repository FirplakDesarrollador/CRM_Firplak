import { BrandGlyph } from "@/components/brand/BrandBackdrop";

/**
 * Pantalla de arranque: el logo y una línea que se mueve mientras el servidor identifica al usuario y arma la
 * primera pantalla. Sin esto la app quedaba vacía (negra en tema oscuro) uno a tres segundos y parecía rota.
 * Solo se ve al abrir la app o al entrar; al cambiar de pantalla dentro del CRM sigue saliendo la silueta de carga.
 */
export default function Loading() {
  return (
    <div className="arranque" role="status" aria-label="Cargando" data-testid="arranque">
      <BrandGlyph size={56} />
      <span className="arranque-linea" aria-hidden="true"><i /></span>
    </div>
  );
}
