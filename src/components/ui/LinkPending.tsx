"use client";

import { useLinkStatus } from "next/link";

/**
 * Va dentro de un `<Link>`: mientras la pantalla de destino carga, marca la fila o tarjeta que lo contiene
 * (regla `[data-pendiente]` en globals.css). Sin esto el sombreado del toque se quita al soltar el dedo y
 * la lista queda igual hasta que llega la página, como si el toque no hubiera servido.
 */
export function LinkPending() {
  const { pending } = useLinkStatus();
  return <span aria-hidden="true" className="enlace-pendiente" data-pendiente={pending ? "" : undefined} />;
}
