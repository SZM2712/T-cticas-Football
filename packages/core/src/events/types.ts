// Contratos del hecho de dominio y de la causalidad (Arquitectura v2.1, §2, §3 y §13).
// El estado guarda solo datos planos: estos tipos no tienen métodos.

import type { GameDay } from "../types/ids";
import type { ActorRef } from "../types/social";

/** IDs de los nodos del grafo causal (prefijos comprobados como libres en el repositorio). */
export type EventId = `ev_${string}`;
export type CommandId = `cmd_${string}`;
export type ActionRequestId = `rq_${string}`;
export type ResolutionId = `rr_${string}`;

/** Posición causal: día de ocurrencia y posición en el contador único de ese día (§3, P0-01). */
export interface CausalPos {
  day: GameDay;
  seq: number;
}

/** Orden total de las posiciones: lexicográfico (día, seq). */
export function comparePos(a: CausalPos, b: CausalPos): number {
  return a.day - b.day || a.seq - b.seq;
}

/**
 * Fases del día en el orden en que el bucle las ejecuta (inventario R2 de la 6C.1). `commands`
 * abre el día (AP-1). `season` es el cierre de la temporada anterior y la apertura de la nueva,
 * que el código procesa al empezar el primer día de la temporada. `market`, `information`,
 * `decisions` y `resolution` existen ya para los manifiestos y las suscripciones; hoy no tienen
 * pasos propios (el mercado sigue dentro de `economy` hasta su migración A5 en la 6D.5).
 * `unscheduled` no es una fase del día: marca lo emitido fuera del planificador (tests unitarios
 * que llaman a un sistema directamente); en una partida real no aparece nunca (V-CG-1).
 */
export const PHASES = [
  "commands", "season", "development", "schedule", "matches", "social", "media", "economy", "market",
  "information", "decisions", "resolution", "close", "unscheduled",
] as const;
export type PhaseKey = (typeof PHASES)[number];
export const phaseIndex = (p: PhaseKey): number => PHASES.indexOf(p);

/** Sistemas en su orden fijo (desempata la clave canónica de una oleada). */
export const SYSTEMS = ["core", "competition", "match", "development", "social", "media", "economy"] as const;
export type SystemId = (typeof SYSTEMS)[number];
export const systemIndex = (s: SystemId): number => SYSTEMS.indexOf(s);

/**
 * Reglas del mundo que causan hechos sin un hecho previo (registro de `RuleKey`, CG6). Los pasos
 * heredados del bucle diario se registran aquí con su sistema: su causa es la regla que los
 * ejecuta. La migración A5 regla a regla (6D.5–6D.11) las irá sustituyendo por causas finas.
 */
export const RULE_KEYS = {
  "season.build": "Calendario de una temporada nueva",
  "season.rollover": "Cierre de la temporada y apertura de la siguiente (1 de julio)",
  "media.awards": "Gala de premios y nominaciones",
  "development.daily": "Desarrollo diario de los jugadores",
  "development.scouting": "Trabajo mensual de los ojeadores",
  "development.retirementReview": "Revisión mensual de retiradas",
  "social.memoryPrune": "Poda mensual de recuerdos",
  "schedule.internationalWindow": "Convocatorias y amistosos al abrirse una ventana FIFA",
  "schedule.tournamentCallUps": "Convocatorias antes de un torneo de selecciones",
  "social.daily": "Vestuario de los clubes dirigidos por humanos",
  "media.daily": "Ciclo diario de los medios",
  "economy.daily": "Economía, mercado, directivas y carrera de los técnicos",
  "core.migrated": "Hecho anterior a la 6C.1, migrado sin causa conocida",
  "core.unscheduled": "Emitido fuera del planificador (solo tests unitarios)",
} as const;
export type RuleKey = keyof typeof RULE_KEYS;

/** Clases de entrada del calendario (`ScheduleKey` = clase:identificador). */
export const SCHEDULE_KINDS = ["fixture"] as const;
export type ScheduleKey = `${(typeof SCHEDULE_KINDS)[number]}:${string}`;

/** Referencia local dentro de una oleada (se sustituye al confirmar; CO7). */
export type LocalRef = `local:${number}`;

export type Cause =
  | { kind: "request"; id: ActionRequestId }
  | { kind: "event"; id: EventId }
  | { kind: "rule"; rule: RuleKey }
  | { kind: "schedule"; slot: ScheduleKey };

export const ANTECEDENT_RELATIONS = ["motivated", "enabled", "aggravated", "mitigated"] as const;
export type AntecedentRelation = (typeof ANTECEDENT_RELATIONS)[number];

export interface Antecedent {
  ref: EventId;
  relation: AntecedentRelation;
  /** 0..1: solo decide qué sobrevive a la compactación (6C.3). */
  relevance: number;
}

/** Disponibilidad adicional a los participantes (§4). Las reglas por tipo llegan en la 6C.4. */
export type AudienceScope = { salience: number; windowDays: number } & (
  | { kind: "institution"; id: string; roles?: string[] }
  | { kind: "competition"; id: string }
  | { kind: "country"; code: string }
  | { kind: "outlet"; id: string }
  | { kind: "global" }
);

export type Tier = "ephemeral" | "season" | "historic" | "permanent";

export interface ActorInEvent {
  actor: ActorRef;
  /** Papel en el hecho: el nombre del campo del payload que lo nombra. */
  role: string;
}

/** Nodo del grafo causal (§13, CausalPos). */
export type NodeRef =
  | { kind: "event"; id: EventId }
  | { kind: "command"; id: CommandId }
  | { kind: "request"; id: ActionRequestId }
  | { kind: "resolution"; id: ResolutionId }
  | { kind: "deferred"; event: EventId; handler: string };
