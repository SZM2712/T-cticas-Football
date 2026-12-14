// Registro de suscripciones (Arquitectura v2.1, §2 y §11): qué sistema reacciona a qué tipo de
// hecho y en qué fase. Lo ejecuta el planificador por oleadas (`waves.ts`).
//
// En la 6C.1 está vacío a propósito: los sistemas actuales leen la bitácora con cursores
// (narrativas, publicaciones) o reaccionan dentro de su propio paso, y pasarlos a suscripciones
// es la migración A5 (6D.5 en adelante). El planificador ya corre en cada fase del día, así que
// el primer suscriptor que se registre funciona sin tocar el bucle.

import type { DomainEvent } from "./log";
import type { EventPayloads, EventType } from "./registry";
import type { Antecedent, AudienceScope, LocalRef, PhaseKey, SystemId } from "./types";
import { isEventType } from "./registry";
import { PHASES } from "./types";

/** Lo que un manejador puede hacer: emitir al búfer de la oleada. Devuelve su referencia local. */
export interface WaveOutput {
  emit<T extends EventType>(
    type: T, payload: EventPayloads[T],
    opts?: { cause?: LocalRef; antecedents?: (Omit<Antecedent, "ref"> & { ref: string })[]; scopes?: AudienceScope[] },
  ): LocalRef;
}

export interface Subscription<T extends EventType = EventType> {
  /** Clave única y estable (forma parte del orden canónico y de las entregas diferidas). */
  id: string;
  system: SystemId;
  phase: PhaseKey;
  type: T;
  handler: (event: DomainEvent<T>, out: WaveOutput) => void;
}

export type AnySubscription = { [T in EventType]: Subscription<T> }[EventType];

/** Comprueba un conjunto de suscripciones (V-REG): claves únicas, tipos registrados, fases del día. */
export function checkSubscriptions(subs: readonly AnySubscription[]): void {
  const ids = new Set<string>();
  for (const s of subs) {
    if (ids.has(s.id)) throw new Error(`V-REG: suscripción repetida (${s.id})`);
    ids.add(s.id);
    if (!isEventType(s.type)) throw new Error(`V-REG: la suscripción ${s.id} escucha un tipo sin registrar (${String(s.type)})`);
    if (!PHASES.includes(s.phase) || s.phase === "unscheduled") throw new Error(`V-REG: la suscripción ${s.id} corre en una fase que no es del día (${s.phase})`);
  }
}

/** Suscripciones del juego. Vacío en la 6C.1 (ver arriba). */
export const SUBSCRIPTIONS: readonly AnySubscription[] = [];

