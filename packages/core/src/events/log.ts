// Registro de hechos y planificador del día (Arquitectura v2.1, §2 y §3).
//
// - Posición causal: un solo contador por día compartido por todas las clases de nodo (hechos,
//   comandos, solicitudes, resoluciones). Lo asigna solo el planificador (`nextPos`).
// - Contexto de paso: cada paso del bucle diario corre dentro de `inStep(world, fase, causa)`.
//   Un hecho emitido ahí toma el día abierto, la fase y, si el emisor no da otra, la causa del
//   paso (la regla o la entrada del calendario que lo ejecuta).
// - Los pasos heredados (los sistemas actuales) confirman cada hecho al emitirlo: con un único
//   manejador por paso, el orden de emisión ES el orden canónico (causa anterior, mismo sistema,
//   índice local creciente). Las oleadas con varios manejadores usan el búfer de `waves.ts`.
//
// El contexto vive fuera del estado (WeakMap por mundo): no se guarda ni entra en el hash.

import type { World } from "../types/domain";
import type { GameDay } from "../types/ids";
import type { ActorRef } from "../types/social";
import { nextId } from "../world/ids";
import { EVENT_REGISTRY, isEventType, type EventPayloads, type EventType } from "./registry";
import {
  RULE_KEYS, SCHEDULE_KINDS, comparePos, type ActorInEvent, type Antecedent, type AudienceScope, type CausalPos, type Cause,
  type EventId, type PhaseKey, type SystemId, type Tier,
} from "./types";

export interface DomainEvent<T extends EventType = EventType> {
  id: EventId;
  /** Día de ocurrencia: inmutable (R2). */
  day: GameDay;
  phase: PhaseKey;
  /** (day, seq) es su posición causal. */
  seq: number;
  type: T;
  v: number;
  source: SystemId;
  actors: ActorInEvent[];
  cause: Cause;
  antecedents: Antecedent[];
  scopes: AudienceScope[];
  tier: Tier;
  payload: EventPayloads[T];
}

/** Hecho de cualquier tipo, con el payload discriminado por `type`. */
export type AnyEvent = { [T in EventType]: DomainEvent<T> }[EventType];

/** Estrecha un hecho de la bitácora a su tipo (para leer `payload` con su forma). */
export function isEvent<T extends EventType>(e: AnyEvent, type: T): e is Extract<AnyEvent, { type: T }> {
  return e.type === type;
}

/**
 * Entrega diferida (§2, "Contrato de diferimiento"): la fase del suscriptor ya había cerrado
 * cuando se confirmó el hecho. Se ejecuta exactamente una vez, el día `deliverDay`, en su fase.
 * Vive en el estado: un guardado entre días conserva las entregas pendientes.
 */
export interface DeferredDelivery {
  event: EventId;
  subscriber: string;
  /** = día del hecho; nunca cambia. */
  emittedDay: GameDay;
  /** = emittedDay + 1. */
  deliverDay: GameDay;
  reason: "phase_closed";
}

/** Estado del planificador causal: siguiente `seq` libre del día `day` y entregas pendientes. */
export interface CausalClock {
  day: GameDay;
  seq: number;
  deferred: DeferredDelivery[];
}

interface StepCtx {
  phase: PhaseKey;
  cause: Cause;
}

const steps = new WeakMap<World, StepCtx[]>();

/** Ejecuta `fn` como un paso del día en la fase dada; lo que emita sin causa propia toma `cause`. */
export function inStep<T>(world: World, phase: PhaseKey, cause: Cause, fn: () => T): T {
  let stack = steps.get(world);
  if (!stack) steps.set(world, (stack = []));
  stack.push({ phase, cause });
  try {
    return fn();
  } finally {
    stack.pop();
  }
}

/** Fase del paso en curso (o `unscheduled` fuera del planificador). */
/** Causa del paso en curso, o undefined fuera del planificador. */
export function currentCause(world: World): Cause | undefined {
  return steps.get(world)?.at(-1)?.cause;
}

export function currentPhase(world: World): PhaseKey {
  return steps.get(world)?.at(-1)?.phase ?? "unscheduled";
}

/** Siguiente posición causal del día abierto. El tiempo no vuelve atrás. */
export function nextPos(world: World, day: GameDay = world.meta.today): CausalPos {
  const clock = world.causal;
  if (day < clock.day) throw new Error(`Posición causal hacia atrás: día ${day} tras ${clock.day}`);
  if (day > clock.day) {
    clock.day = day;
    clock.seq = 0;
  }
  return { day, seq: clock.seq++ };
}

const PERSON_PREFIXES = ["pl_", "mg_", "st_", "ag_", "jr_", "pn_"];
const INSTITUTION_PREFIXES = ["cl_", "nt_"];

/** Actor a partir de su ID: el tipo va aparte y el prefijo dice dónde se creó (§6). */
export function actorRefOf(id: string): ActorRef | undefined {
  if (PERSON_PREFIXES.some((p) => id.startsWith(p))) return { kind: "person", id };
  if (INSTITUTION_PREFIXES.some((p) => id.startsWith(p))) return { kind: "institution", id };
  if (id.startsWith("cx_")) return { kind: "collective", id };
  return undefined;
}

/** Actores de un hecho según los campos que el registro marca para su tipo. */
export function eventActors(type: EventType, payload: Record<string, unknown>): ActorInEvent[] {
  const out: ActorInEvent[] = [];
  for (const field of EVENT_REGISTRY[type].actors) {
    const v = payload[field];
    if (typeof v !== "string" || !v) continue;
    const actor = actorRefOf(v);
    if (actor) out.push({ actor, role: field });
  }
  return out;
}

const EVENT_ID = /^ev_(\d+)$/;

/** Busca un hecho por su ID. Los IDs son densos y el registro solo crece: índice = número − 1. */
export function readEvent(world: World, id: string): AnyEvent | undefined {
  const m = EVENT_ID.exec(id);
  if (!m) return undefined;
  const e = world.events[Number(m[1]) - 1];
  return e && e.id === id ? e : undefined;
}

/** Posición de un nodo citado como causa, o undefined si no existe. */
export function causePos(world: World, cause: Cause): CausalPos | undefined {
  if (cause.kind === "event") {
    const e = readEvent(world, cause.id);
    return e ? { day: e.day, seq: e.seq } : undefined;
  }
  if (cause.kind === "request") return world.ledger.requests[cause.id]?.pos;
  return undefined;
}

/** Comprueba la causa y los antecedentes de un hecho nuevo (CG1–CG6, CO1). Lanza si fallan. */
export function checkCauses(world: World, pos: CausalPos, cause: Cause, antecedents: readonly Antecedent[]): void {
  if (cause.kind === "rule" && !Object.prototype.hasOwnProperty.call(RULE_KEYS, cause.rule)) throw new Error(`CG6: regla no registrada (${cause.rule})`);
  if (cause.kind === "schedule" && !SCHEDULE_KINDS.some((k) => cause.slot.startsWith(`${k}:`))) throw new Error(`CG6: entrada de calendario no registrada (${cause.slot})`);
  if (cause.kind === "event" || cause.kind === "request") {
    const p = causePos(world, cause);
    if (!p) throw new Error(`CG5: la causa ${cause.id} no existe`);
    if (comparePos(p, pos) >= 0) throw new Error(`CG4/CO1: la causa ${cause.id} no es anterior`);
  }
  const seen = new Set<string>();
  for (const a of antecedents) {
    if (cause.kind === "event" && a.ref === cause.id) throw new Error("CG2: la causa repetida como antecedente");
    if (seen.has(a.ref)) throw new Error(`CG3: antecedente repetido (${a.ref})`);
    seen.add(a.ref);
    if (!(a.relevance >= 0 && a.relevance <= 1)) throw new Error("Antecedente con relevancia fuera de [0, 1]");
    const e = readEvent(world, a.ref);
    if (!e) throw new Error(`CG5: el antecedente ${a.ref} no existe`);
    if (comparePos(e, pos) >= 0) throw new Error(`CG4/CO1: el antecedente ${a.ref} no es anterior`);
  }
}

export interface EmitOptions {
  cause?: Cause;
  antecedents?: Antecedent[];
  scopes?: AudienceScope[];
}

/**
 * Emite y confirma un hecho en el paso en curso: posición del día abierto, ID `ev_` y causa (la
 * dada o la del paso). Fuera del planificador queda marcado `unscheduled` (solo tests).
 */
export function emit<T extends EventType>(world: World, type: T, payload: EventPayloads[T], opts: EmitOptions = {}): DomainEvent<T> {
  if (!isEventType(type)) throw new Error(`V-REG: tipo de hecho no registrado (${String(type)})`);
  const ctx = steps.get(world)?.at(-1);
  const phase = ctx?.phase ?? "unscheduled";
  const cause: Cause = opts.cause ?? ctx?.cause ?? { kind: "rule", rule: "core.unscheduled" };
  const antecedents = opts.antecedents ?? [];
  const pos = nextPos(world);
  checkCauses(world, pos, cause, antecedents);
  const spec = EVENT_REGISTRY[type];
  const e: DomainEvent<T> = {
    id: nextId<EventId>(world, "ev", 7), day: pos.day, phase, seq: pos.seq, type, v: spec.v, source: spec.source,
    actors: eventActors(type, payload as Record<string, unknown>), cause, antecedents, scopes: opts.scopes ?? [], tier: spec.tier,
    payload,
  };
  (world.events as DomainEvent[]).push(e as DomainEvent);
  return e;
}
