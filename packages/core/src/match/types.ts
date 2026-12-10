// Tipos del motor de partido. La entrada (`MatchInput`) es una instantánea completa: con
// la misma entrada y el mismo `seedPath` el motor produce exactamente el mismo partido.

import type { Position } from "../config/attributes";
import type { PlayerDetail } from "../types/domain";
import type { PlayerId, TeamId } from "../types/ids";

export type {
  FormationId, Tactics, SetPieces, PlayerInstruction, InstructionKey, TacticsPlan, CornerRoutine, CornerCrowd,
  FreeKickRoutine, ThrowInRoutine, KickoffRoutine, MatchChange, Intervention,
} from "../types/tactics";
import type { InstructionKey, Intervention, Tactics } from "../types/tactics";

/** Habilidades que usa el motor (1–20), ya combinadas a partir de los atributos. */
export interface Skills {
  passing: number;
  vision: number;
  firstTouch: number;
  technique: number;
  dribbling: number;
  crossing: number;
  finishing: number;
  longShots: number;
  heading: number;
  aerial: number;
  tackling: number;
  marking: number;
  positioning: number;
  anticipation: number;
  composure: number;
  decisions: number;
  pace: number;
  agility: number;
  strength: number;
  stamina: number;
  workRate: number;
  aggression: number;
  penalties: number;
  freeKicks: number;
  keeping: number;
  oneOnOnes: number;
  naturalFitness: number;
}

export interface SheetPlayer {
  id: PlayerId;
  /** Posición natural. */
  position: Position;
  /** Familiaridad con el puesto que ocupa en el once (0..1); en el banquillo, 1. */
  familiarity: number;
  /** Forma física al empezar (0..1). */
  fitness: number;
  skills: Skills;
  /** Ocultos relevantes (1–20). */
  consistency: number;
  bigMatches: number;
  pressure: number;
  injuryProneness: number;
  temperament: number;
  /** −1..1 */
  morale: number;
  /** Encaje en el club −1..1 (0 en clubes sin vestuario simulado). */
  fit: number;
  /** CA en su posición natural (para decidir cambios). */
  ability: number;
  /** Instrucciones que le dio el técnico antes del partido. */
  instructions: InstructionKey[];
  /**
   * Probabilidad de que cumpla cada instrucción (también las que se le den en directo).
   * Sale de su carácter y de la autoridad del técnico; nunca se muestra como número.
   */
  compliance: Record<InstructionKey, number>;
}

export interface TeamSheet {
  team: TeamId;
  /** Lo dirige un humano: la IA rival puede reaccionar a sus cambios, no al revés. */
  human?: boolean;
  tactics: Tactics;
  /** Once inicial en el orden de los puestos de la formación. */
  xi: SheetPlayer[];
  bench: SheetPlayer[];
}

export interface MatchInput {
  /** Ruta del stream RNG del partido (`match/<id>`). */
  seedPath: string;
  home: TeamSheet;
  away: TeamSheet;
  neutral: boolean;
  /** Hay que decidir un ganador (prórroga y penaltis si hace falta). */
  decisive: boolean;
  /** Goles previos de la eliminatoria [local de este partido, visitante]. */
  aggregate?: [number, number];
  /** 0..1 importancia (finales, derbis): activa el rasgo de partidos grandes. */
  importance: number;
  /** Rigor del árbitro (1–20). */
  refStrictness: number;
}

export type Side = 0 | 1;

export type MatchEventType =
  | "kickoff"
  | "goal"
  | "ownGoal"
  | "shotSaved"
  | "shotOff"
  | "shotBlocked"
  | "woodwork"
  | "foul"
  | "penaltyAwarded"
  | "yellow"
  | "red"
  | "corner"
  | "sub"
  | "injury"
  | "halfTime"
  | "fullTime"
  | "extraTime"
  | "shootout"
  | "penaltyScored"
  | "penaltyMissed"
  /** Cambio táctico (detail: formación, "style", "instructions" o "response" de la IA). */
  | "tactical";

export type GoalKind = "open" | "header" | "penalty" | "freeKick" | "longShot" | "rebound" | "ownGoal";

export interface MatchEvent {
  /** Segundo del reloj del partido (la 2.ª parte empieza en 2700). */
  t: number;
  /** Minuto mostrado (1..120) y añadido (45+2 → minute 45, added 2). */
  minute: number;
  added: number;
  side: Side;
  type: MatchEventType;
  player?: PlayerId;
  /** Asistente, jugador que entra, jugador que comete la falta… */
  other?: PlayerId;
  /** Detalle codificado (tipo de gol, segunda amarilla, días de lesión…). */
  detail?: string;
  /** Puesto (0..10) afectado en cambios y expulsiones, para el visor. */
  slot?: number;
}

export interface TeamStats {
  shots: number;
  onTarget: number;
  xg: number;
  /** Segundos con el balón. */
  possession: number;
  passes: number;
  passesCompleted: number;
  tackles: number;
  fouls: number;
  corners: number;
  yellow: number;
  red: number;
}

export interface PlayerLine {
  id: PlayerId;
  side: Side;
  started: boolean;
  minutes: number;
  rating: number;
  goals: number;
  assists: number;
  yellow: number;
  red: boolean;
  /** Días de baja si se lesionó. */
  injuryDays?: number;
  /** Condición física al terminar (0..1). */
  condition: number;
  /** Detalle de juego: contado jugada a jugada (motor completo) o estimado (rápido). */
  detail?: PlayerDetail;
}

/**
 * Fotogramas clave para el visor 2D: el motor ya decidió todo; el visor solo interpola.
 * Arrays planos para que pesen poco: `pos` tiene 44 valores por fotograma (x, y de los
 * 11 puestos del local y luego del visitante; −1 si el puesto quedó vacío).
 */
export interface Frames {
  /** Tiempo real acumulado (s) de cada fotograma. */
  t: number[];
  ball: number[];
  pos: number[];
  /** Equipo con el balón. */
  owner: Side[];
  /** Índice del evento que ocurre en ese fotograma, o −1. */
  event: number[];
  /** Eventos ya ocurridos al llegar a ese fotograma (para el registro del visor). */
  evCount: number[];
  /** Reloj del partido (s) en ese fotograma: la 2.ª parte empieza en 2700. */
  clock: number[];
  /** Unidad de simulación en curso en ese fotograma (para intervenir en directo). */
  step: number[];
  /** Ocupantes de los 11 puestos de cada equipo desde el fotograma `at` (cambios, expulsiones, sistema). */
  rosters: { at: number; side: Side; ids: (PlayerId | null)[] }[];
}

/** Si el jugador siguió cada instrucción (consecuencia que se recuerda en el mundo). */
export interface InstructionOutcome {
  player: PlayerId;
  key: InstructionKey;
  followed: boolean;
  /** Minuto si se dio durante el partido. */
  minute?: number;
}

export interface MatchReport {
  seedPath: string;
  score: [number, number];
  pens?: [number, number];
  extraTime: boolean;
  events: MatchEvent[];
  stats: [TeamStats, TeamStats];
  players: PlayerLine[];
  /** Ocupantes iniciales de los 11 puestos de cada equipo y formación usada. */
  lineups: [PlayerId[], PlayerId[]];
  tactics: [Tactics, Tactics];
  instructions: InstructionOutcome[];
  /** Intervenciones en directo aplicadas (para repetir o auditar el partido). */
  interventions?: Intervention[];
  frames?: Frames;
}
