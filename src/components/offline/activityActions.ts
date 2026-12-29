"use client";

import { createContext } from "react";
import type { OutboxItem } from "@/lib/offline/types";

/**
 * Lo que una fila de la agenda necesita para completar o reprogramar una actividad sin señal: de quién es la sesión
 * (sin ella no se guarda nada) y el cambio vigente de cada actividad.
 */
export const ActivityActions = createContext<{
  userId: string | null;
  changes: Map<string, OutboxItem>;
  /** El acta sin señal de cada reunión (en curso, sin enviar o recién enviada), por el id de la reunión. */
  minutes: Map<string, OutboxItem>;
  /** Actividades que ya vienen en la descarga: una reunión registrada aquí y ya descargada se maneja desde su fila. */
  downloaded: Set<string>;
}>({ userId: null, changes: new Map(), minutes: new Map(), downloaded: new Set() });
