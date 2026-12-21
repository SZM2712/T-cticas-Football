// Registro de tipos de hecho (Arquitectura v2.1, §11 "Registros"). Es también el inventario
// exacto de la 6C.1 (R1): todo tipo que el núcleo emite está aquí con su dueño, su versión de
// payload, su nivel de retención, la fase en la que nace y los campos que nombran actores.
// Emitir un tipo que no está registrado es un error (V-REG).

import type { PhaseKey, SystemId, Tier } from "./types";

/** Payload de cada tipo de hecho, versión vigente. Solo datos planos. */
export interface EventPayloads {
  // ── Núcleo: comandos y solicitudes ──
  /** Una solicitud rechazada: lo ve quien pidió (§5, `rejected` produce exactamente uno). */
  "action.rejected": { action: string; reason: string; by: string };
  /**
   * Un comando aceptado que no produjo un hecho propio de su sistema (fijar la táctica, el plan,
   * leer el correo…): todo cambio de estado pasa por un hecho (§5). `subject` es la entidad sobre
   * la que actuó (jugador, equipo, negociación…).
   */
  "manager.acted": { action: string; manager: string; subject: string };
  // ── Competición ──
  competitionFinished: { competitionId: string; kind: string; winner: string };
  // ── Partido ──
  "match.redCard": { player: string; match: string; matches: number };
  "player.injured": { player: string; match: string; days: number };
  "player.ignoredInstruction": { player: string; instruction: string; match: string };
  // ── Desarrollo ──
  "player.retired": { player: string; age: number; reason?: string };
  "player.prodigy": { player: string; club: string };
  "player.agingToll": { player: string };
  "player.breakthrough": { player: string };
  "player.consideringRetirement": { player: string; reason: string };
  "player.retirementDecision": { player: string; reason: string; decision: string; approach: string };
  "player.mentorClash": { player: string; mentor: string };
  "player.planIgnored": { player: string; parts: string[] };
  // ── Vestuario ──
  "manager.tookCharge": { manager: string; club: string };
  "manager.presentation": { club: string; style: string; objective: string; approach: string; agree: number; doubt: number; disagree: number };
  "manager.teamMeeting": { club: string; style: string; objective: string; approach: string; agree: number; doubt: number; disagree: number };
  "player.egoStep": { player: string; dynamic: string; step: number; channel: string; other?: string };
  "manager.talk": { player: string; topic: string; success: boolean; lowball?: boolean };
  "manager.promiseBroken": { commitment: string; player: string; type: string };
  "manager.captain": { player: string };
  "manager.persuadedRetirement": { player: string; approach: string };
  "manager.delegation": { manager: string; offers?: boolean; renewals?: boolean; press?: boolean };
  // ── Medios ──
  "media.caseOpened": { club: string; case: string; kind: string };
  "media.caseResolved": { club: string; case: string; status: string };
  "media.appeal": { club: string; case: string; outcome: string };
  "media.refereeReport": { match: string; club: string; referee: string; player?: string; incident: string };
  "media.controversy": { club: string; referee: string; match: string; index: number; kind: string };
  "media.hypocrisy": { manager: string; club: string; topic: string; before: string; now: string };
  "awards.nominees": { season: number };
  "awards.gala": { season: number };
  "award.won": { kind: string; winner: string; club: string };
  // ── Economía, mercado, directivas y carrera ──
  "club.crisis": { club: string; cause: string; profile: string; parts: Record<string, number> };
  "club.capitalInjection": { club: string; amount: number };
  "club.analyticsOrdered": { club: string; tier: string; cost: number };
  "club.analyticsReady": { club: string; tier: string };
  "manager.sacked": { club: string; manager: string; compensation: number };
  "manager.resigned": { club: string; manager: string; compensation: number };
  "manager.expired": { club: string; manager: string; compensation: number };
  "manager.poached": { club: string; manager: string; compensation: number };
  "board.vacancy": { club: string };
  "board.aiSacked": { club: string; coach: string };
  "board.hired": { club: string; coach: string };
  "manager.jobOffer": { club: string; manager: string; poach: boolean };
  "manager.applied": { club: string; manager: string };
  "board.applicationLeaked": { club: string; manager: string; other: string };
  "manager.declinedJob": { club: string; manager: string };
  /** Renovación del contrato de un técnico humano. */
  "manager.renewed": { club: string; manager: string };
  /** Renovación de un jugador que hace el técnico (antes compartía tipo con la de arriba). */
  "manager.playerRenewed": { player: string; wage: number; years: number };
  "manager.renewalBroken": { player: string; rounds: number };
  "manager.startedUnemployed": { manager: string };
  "market.loanReturn": { player: string; from: string; to: string };
  "market.freeAgent": { player: string; from: string };
  "market.renewal": { player: string; club: string; clause: number };
  "club.climateCrisis": { club: string; causes: string };
  "club.climateCalm": { club: string };
  "fans.protest": { club: string; against: string };
  "player.transferRequest": { player: string; club: string; reason: string };
  "market.interest": { player: string; club: string };
  "assistant.offer": { club: string; player: string; accepted: boolean };
  "assistant.renewed": { club: string; player: string; wage: number; years: number };
  "market.transfer": { player: string; from: string; to: string; fee: number; kind: string };
  "board.ultimatum": { club: string; manager: string; points: number };
  "board.warning": { club: string; manager: string };
  "board.sacked": { club: string; manager: string };
  "board.projectFailed": { club: string; manager: string };
  "board.project": { club: string; support: string };
  "manager.projectPitch": { player: string; success: boolean };
}

export type EventType = keyof EventPayloads;

export interface EventSpec {
  /** Sistema dueño: el único que lo emite. */
  source: SystemId;
  /** Versión del payload. Cambiar el payload exige versión nueva y un upcaster. */
  v: number;
  /** Nivel de retención (lo usa la compactación de la 6C.3). */
  tier: Tier;
  /** Fase en la que nace en el bucle actual (la usa la migración de hechos antiguos). */
  phase: PhaseKey;
  /** Campos del payload que nombran actores (persona o institución). */
  actors: readonly string[];
}

const spec = (source: SystemId, phase: PhaseKey, tier: Tier, actors: readonly string[]): EventSpec => ({ source, v: 1, tier, phase, actors });

/**
 * Registro. `phase` es la fase habitual; un mismo tipo puede nacer en otra si su sistema corre
 * en varias (por ejemplo, un despido por la directiva en `economy` o por un comando).
 */
export const EVENT_REGISTRY: { readonly [T in EventType]: EventSpec } = {
  "action.rejected": spec("core", "commands", "ephemeral", ["by"]),
  "manager.acted": spec("core", "commands", "ephemeral", ["manager", "subject"]),

  competitionFinished: spec("competition", "matches", "historic", ["winner"]),

  "match.redCard": spec("match", "matches", "season", ["player"]),
  "player.injured": spec("match", "matches", "season", ["player"]),
  "player.ignoredInstruction": spec("match", "matches", "ephemeral", ["player"]),

  "player.retired": spec("development", "season", "historic", ["player"]),
  "player.prodigy": spec("development", "season", "historic", ["player", "club"]),
  "player.agingToll": spec("development", "season", "season", ["player"]),
  "player.breakthrough": spec("development", "season", "season", ["player"]),
  "player.consideringRetirement": spec("development", "development", "season", ["player"]),
  "player.retirementDecision": spec("development", "development", "season", ["player"]),
  "player.mentorClash": spec("development", "development", "ephemeral", ["player", "mentor"]),
  "player.planIgnored": spec("development", "development", "ephemeral", ["player"]),

  "manager.tookCharge": spec("social", "commands", "historic", ["manager", "club"]),
  "manager.presentation": spec("social", "commands", "season", ["club"]),
  "manager.teamMeeting": spec("social", "commands", "season", ["club"]),
  "player.egoStep": spec("social", "social", "ephemeral", ["player", "other"]),
  "manager.talk": spec("social", "commands", "season", ["player"]),
  "manager.promiseBroken": spec("social", "social", "season", ["player"]),
  "manager.captain": spec("social", "commands", "season", ["player"]),
  "manager.persuadedRetirement": spec("social", "commands", "season", ["player"]),
  "manager.delegation": spec("social", "commands", "ephemeral", ["manager"]),

  "media.caseOpened": spec("media", "media", "season", ["club"]),
  "media.caseResolved": spec("media", "media", "season", ["club"]),
  "media.appeal": spec("media", "commands", "season", ["club"]),
  "media.refereeReport": spec("media", "matches", "season", ["club", "referee", "player"]),
  "media.controversy": spec("media", "matches", "season", ["club", "referee"]),
  "media.hypocrisy": spec("media", "commands", "season", ["manager", "club"]),
  "awards.nominees": spec("media", "season", "season", []),
  "awards.gala": spec("media", "season", "historic", []),
  "award.won": spec("media", "season", "historic", ["winner", "club"]),

  "club.crisis": spec("economy", "economy", "season", ["club"]),
  "club.capitalInjection": spec("economy", "economy", "historic", ["club"]),
  "club.analyticsOrdered": spec("economy", "commands", "season", ["club"]),
  "club.analyticsReady": spec("economy", "economy", "season", ["club"]),
  "manager.sacked": spec("economy", "economy", "historic", ["club", "manager"]),
  "manager.resigned": spec("economy", "commands", "historic", ["club", "manager"]),
  "manager.expired": spec("economy", "season", "historic", ["club", "manager"]),
  "manager.poached": spec("economy", "commands", "historic", ["club", "manager"]),
  "board.vacancy": spec("economy", "economy", "season", ["club"]),
  "board.aiSacked": spec("economy", "economy", "historic", ["club", "coach"]),
  "board.hired": spec("economy", "economy", "historic", ["club", "coach"]),
  "manager.jobOffer": spec("economy", "economy", "season", ["club", "manager"]),
  "manager.applied": spec("economy", "commands", "season", ["club", "manager"]),
  "board.applicationLeaked": spec("economy", "commands", "season", ["club", "manager"]),
  "manager.declinedJob": spec("economy", "commands", "season", ["club", "manager"]),
  "manager.renewed": spec("economy", "season", "historic", ["club", "manager"]),
  "manager.playerRenewed": spec("economy", "commands", "season", ["player"]),
  "manager.renewalBroken": spec("economy", "commands", "season", ["player"]),
  "manager.startedUnemployed": spec("economy", "commands", "historic", ["manager"]),
  "market.loanReturn": spec("economy", "season", "season", ["player", "from", "to"]),
  "market.freeAgent": spec("economy", "season", "season", ["player", "from"]),
  "market.renewal": spec("economy", "economy", "season", ["player", "club"]),
  "club.climateCrisis": spec("economy", "economy", "season", ["club"]),
  "club.climateCalm": spec("economy", "economy", "season", ["club"]),
  "fans.protest": spec("economy", "economy", "season", ["club"]),
  "player.transferRequest": spec("economy", "economy", "season", ["player", "club"]),
  "market.interest": spec("economy", "economy", "ephemeral", ["player", "club"]),
  "assistant.offer": spec("economy", "economy", "ephemeral", ["club", "player"]),
  "assistant.renewed": spec("economy", "economy", "season", ["club", "player"]),
  "market.transfer": spec("economy", "economy", "historic", ["player", "from", "to"]),
  "board.ultimatum": spec("economy", "economy", "season", ["club", "manager"]),
  "board.warning": spec("economy", "economy", "season", ["club", "manager"]),
  "board.sacked": spec("economy", "economy", "historic", ["club", "manager"]),
  "board.projectFailed": spec("economy", "economy", "season", ["club", "manager"]),
  "board.project": spec("economy", "commands", "season", ["club"]),
  "manager.projectPitch": spec("economy", "commands", "season", ["player"]),
};

export const isEventType = (t: string): t is EventType => Object.prototype.hasOwnProperty.call(EVENT_REGISTRY, t);
