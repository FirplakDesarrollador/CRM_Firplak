"use client";

import Link from "next/link";
import { useState, type ComponentProps } from "react";

/**
 * Enlace a una ficha dentro de una lista: no la precarga al aparecer en pantalla, solo cuando la persona pone el
 * dedo o el cursor encima (o llega con el teclado). Con el enlace normal cada fila visible pedía su ficha al
 * servidor (una petición con sus consultas por fila) y esa ráfaga le quitaba tiempo a la ficha que sí se abría.
 */
export function IntentLink(props: Omit<ComponentProps<typeof Link>, "prefetch">) {
  const [intent, setIntent] = useState(false);
  const mark = () => setIntent(true);
  return <Link {...props} prefetch={intent ? null : false} onMouseEnter={mark} onTouchStart={mark} onFocus={mark} />;
}
