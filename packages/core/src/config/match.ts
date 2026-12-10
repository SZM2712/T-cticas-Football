// Diales del motor de partido (Fase 2). Cada constante documenta qué controla; son los
// valores que ajusta la simulación de balance (`npm run sim`, docs/balance/fase2.md).

import type { Position } from "./attributes";

// ── Tiempo ──────────────────────────────────────────────────────────────────

/** Segundos que consume cada tipo de acción [mín, máx]. */
export const ACTION_SECONDS = {
  recycle: [3, 6],
  progress: [4, 8],
  long: [5, 9],
  through: [4, 7],
  dribble: [3, 6],
  cross: [4, 6],
  shot: [2, 4],
} as const;
/** Tiempo muerto tras cada interrupción (segundos). */
export const DEAD_SECONDS = {
  goal: 70,
  foul: 28,
  corner: 35,
  goalKick: 25,
  throwIn: 14,
  sub: 30,
  injury: 75,
  card: 25,
} as const;
/** Añadido de cada parte [mín, máx] en minutos. */
export const STOPPAGE_FIRST = [0, 3] as const;
export const STOPPAGE_SECOND = [2, 7] as const;

// ── Resolución de duelos (escala logística) ─────────────────────────────────

/** Logits por punto de diferencia de atributo (1–20) entre atacante y defensor. */
export const SKILL_K = 0.09;
/** Ventaja de campo en cada duelo del local (logits). */
export const HOME_EDGE = 0.04;
/** Penalización por cada jugador de menos (logits en cada duelo). */
export const MAN_DOWN = 0.28;
/** Logit base de éxito de cada tipo de pase. */
export const PASS_BASE = { recycle: 2.7, progress: 1.45, long: 0.15, through: -1.3 } as const;
/** Logit base del regate. */
export const DRIBBLE_BASE = 0.12;
/** Logit base de que un centro llegue a un rematador. */
export const CROSS_BASE = -0.85;
/** Probabilidad de que un despeje tras centro acabe en córner. */
export const CROSS_CORNER = 0.45;
/** Probabilidad de que un córner acabe en remate. */
export const CORNER_SHOT = 0.3;
/** Dificultad de pasar en el último tercio: logits en contra por cada 0.1 de campo más allá de 0.7. */
export const FINAL_THIRD_PENALTY = 0.22;
/** Presión sobre el rematador: logits de xG en contra por unidad de presión cercana. */
export const SHOT_PRESSURE = 0.15;
/** Presión alta: logits a favor del defensor cuando el balón está en campo del rival × intensidad. */
export const PRESS_EDGE = 0.55;

/** Mentalidad y riesgo: logits a favor del atacante por punto de mentalidad propia y del rival. */
export const MENTALITY_EDGE = 0.12;
/** Gestión del marcador: cambio de mentalidad del que gana (−) y del que pierde (+) al final. */
export const GAME_STATE_SHIFT = 0.7;
/** Minutos entre los que la gestión del marcador pasa de 0 a su valor completo. */
export const GAME_STATE_RAMP = [50, 85] as const;

/** Partidos abiertos o trabados: dispersión del factor común de ocasiones de ambos equipos. */
export const OPENNESS_SD = 0.3;

// ── Elección de acción (pesos relativos) ────────────────────────────────────

export const ACTION_WEIGHTS = {
  shotBox: 1.8,
  shotBoxWide: 0.45,
  shotLong: 0.55,
  cross: 1.25,
  through: 0.5,
  dribble: 0.55,
  progress: 2.2,
  recycle: 2.0,
  long: 0.35,
  longDirect: 1.0,
} as const;

// ── Disparos ────────────────────────────────────────────────────────────────

/** Probabilidad base de gol (xG) por tipo de ocasión, para un rematador y un portero medios. */
export const XG_BASE = {
  box: 0.105,
  boxClose: 0.24,
  boxWide: 0.05,
  long: 0.032,
  header: 0.085,
  oneOnOne: 0.28,
  penalty: 0.76,
  freeKick: 0.065,
  cornerHeader: 0.07,
  rebound: 0.26,
} as const;
/** Logits de xG por punto de calidad del rematador y del portero. */
export const SHOOTER_K = 0.11;
export const KEEPER_K = 0.09;
/** Probabilidad de que un tiro sea bloqueado por un defensor (según tipo). */
export const BLOCK_CHANCE = { box: 0.2, long: 0.3, other: 0.08 } as const;
/** Fracción de los tiros no convertidos que van a puerta (base). */
export const ON_TARGET_SHARE = 0.4;
/** Tras una parada: córner / rechace aprovechable. */
export const SAVE_CORNER = 0.33;
export const SAVE_REBOUND = 0.1;
/** Tras un bloqueo: córner. */
export const BLOCK_CORNER = 0.4;

// ── Faltas, tarjetas y lesiones ─────────────────────────────────────────────

/** Probabilidad de falta en un regate fallido (× agresividad del defensor). */
export const FOUL_ON_TACKLE = 0.35;
/** Falta táctica tras un regate superado en la zona media (corta la contra). */
export const TACTICAL_FOUL = 0.08;
/** Faltas sueltas por posesión (disputas, empujones) por acción. */
export const LOOSE_FOUL = 0.02;
/** Las faltas dentro del área (penalti) son más raras: multiplicador de la probabilidad de falta. */
export const BOX_FOUL_MULT = 0.35;
/** Amarilla por falta (base, × rigor del árbitro y agresividad). */
export const YELLOW_PER_FOUL = 0.2;
/** Multiplicador de amarilla en falta táctica. */
export const TACTICAL_YELLOW_MULT = 2.5;
/** Un amonestado se cuida: multiplica su probabilidad de falta y de que el árbitro le saque otra amarilla. */
export const BOOKED_CAUTION = { foul: 0.5, card: 0.6 } as const;
/** Roja directa por falta (base). */
export const RED_PER_FOUL = 0.0012;
/** Amarillas por protestas por equipo y minuto (× temperamento volátil). */
export const DISSENT_PER_MINUTE = 0.0012;
/** Lesión por minuto y jugador (base, × propensión y cansancio). */
export const INJURY_PER_MINUTE = 0.000055;
/** Lesión del jugador que recibe una falta. */
export const INJURY_ON_FOUL = 0.012;
/** Duración de lesiones [probabilidad, días mín, días máx]. */
export const INJURY_DAYS: readonly (readonly [number, number, number])[] = [
  [0.68, 3, 14],
  [0.25, 15, 45],
  [0.07, 60, 220],
];

// ── Físico ──────────────────────────────────────────────────────────────────

/** Desgaste de condición por minuto (× (1.35 − aguante/20) × intensidad). */
export const FATIGUE_PER_MINUTE = 0.0034;
/** Rendimiento según condición: (base + (1 − base) × condición). */
export const CONDITION_FLOOR = 0.78;
/** Recuperación diaria de forma física (× (0.6 + condición natural/25)). */
export const RECOVERY_PER_DAY = 0.085;
/** Dispersión del estado de forma del día (× (1.1 − regularidad/20)). */
export const FORM_SD = 0.085;

// ── Cambios ─────────────────────────────────────────────────────────────────

export const MAX_SUBS = 5;
export const SUB_WINDOWS = 3;
export const BENCH_SIZE = 9;
/** Condición por debajo de la cual el entrenador cambia a un jugador. */
export const SUB_CONDITION = 0.74;

// ── Valoración ──────────────────────────────────────────────────────────────

export const RATING_BASE = 6.2;

// ── Modelo rápido (LOD ligero), calibrado contra el motor completo ──────────

export const QUICK = {
  /** Goles esperados de referencia del local y del visitante. */
  baseHome: 1.45,
  baseAway: 1.2,
  neutral: 1.32,
  /**
   * Peso de la diferencia de nivel del once (goles en escala log por punto de CA). Con 0,45 el rápido
   * reparte la diferencia de goles por brecha de nivel como el motor completo (antes, con 0,27, aplanaba
   * a los grandes) y, con los superequipos de LEAGUE_QUALITY_SHAPE, el campeón de una gran liga hace
   * ~86 puntos y el mejor ataque ~86 goles por 38 partidos (real: ~88–90 y ~88).
   */
  k: 0.45,
  /**
   * Componente común de goles de ambos equipos (Poisson bivariante, Karlis y Ntzoufras 2003): sube los
   * empates sin cambiar los goles esperados de cada uno. Sin él, los superequipos dejaban los empates
   * por debajo del 24 %.
   */
  shared: 0.1,
} as const;

// ── Instrucciones individuales y balón parado ───────────────────────────────

/**
 * Efecto de cada instrucción cumplida. shot/dribble/cross/long/short/through multiplican
 * el peso de esa acción; dx desplaza su posición (fracción de campo); press y tackle son
 * logits a favor como defensor; fatigue y foul multiplican cansancio y faltas.
 */
export const INSTRUCTION_EFFECTS = {
  shootMore: { shot: 1.5 },
  shootLess: { shot: 0.55 },
  dribbleMore: { dribble: 1.6 },
  dribbleLess: { dribble: 0.5 },
  crossMore: { cross: 1.6 },
  passShort: { long: 0.35, short: 1.15, through: 0.8 },
  passLong: { long: 1.8, through: 1.3, short: 0.9 },
  getForward: { dx: 0.06, shot: 1.15, fatigue: 1.1 },
  stayBack: { dx: -0.06, shot: 0.8 },
  pressMore: { press: 0.12, fatigue: 1.25 },
  pressLess: { press: -0.08, fatigue: 0.85 },
  tackleHarder: { tackle: 0.15, foul: 1.4 },
  stayOnFeet: { tackle: -0.1, foul: 0.55 },
} as const;

/** Rutinas de córner: multiplicador de la probabilidad de remate y de su xG. */
export const CORNER_ROUTINES = {
  nearPost: { shot: 1.1, xg: 0.9 },
  farPost: { shot: 0.95, xg: 1.1 },
  short: { shot: 0, xg: 1 },
  edgeOfBox: { shot: 0.6, xg: 1 },
} as const;
/** Cuántos suben al córner: multiplicador del remate y probabilidad de contra rival tras el despeje. */
export const CORNER_CROWD = {
  stay: { shot: 0.85, counter: 0.08 },
  some: { shot: 1, counter: 0.2 },
  all: { shot: 1.18, counter: 0.4 },
} as const;
/** Probabilidad de tirar directo una falta en zona de disparo según la rutina. */
export const FREE_KICK_DIRECT = { shoot: 0.6, cross: 0.2, short: 0 } as const;
/** Ventaja (logits) de un saque de banda largo al área frente a un centro normal. */
export const LONG_THROW_BONUS = 0.05;

// ── Detalle de juego estimado en el motor rápido ────────────────────────────

/**
 * Ritmos por 90 minutos de un jugador de nivel medio (12) en cada línea, para estimar el detalle
 * de juego de los partidos del motor rápido. Calibrados contra el motor completo (mismo mundo,
 * liga con motor completo frente a liga con motor rápido) para que comparar jugadores de ligas
 * distintas sea justo.
 */
export const QUICK_DETAIL = {
  GK: { passes: 24, keyPasses: 0.02, dribbles: 0, tackles: 0.01, interceptions: 0.35, shots: 0, crosses: 0, aerials: 0.6, fouls: 0.05, fouled: 0.1, clearances: 0.8, blocks: 0 },
  DEF: { passes: 38, keyPasses: 0.35, dribbles: 0.5, tackles: 1.4, interceptions: 1.6, shots: 0.4, crosses: 0.6, aerials: 2.6, fouls: 1.1, fouled: 0.6, clearances: 2.4, blocks: 0.5 },
  MID: { passes: 42, keyPasses: 1.0, dribbles: 1.0, tackles: 1.3, interceptions: 1.25, shots: 1.0, crosses: 1.0, aerials: 1.4, fouls: 1.2, fouled: 1.2, clearances: 0.6, blocks: 0.25 },
  FWD: { passes: 22, keyPasses: 1.0, dribbles: 1.5, tackles: 0.6, interceptions: 1.7, shots: 2.4, crosses: 1.1, aerials: 2.2, fouls: 0.9, fouled: 1.4, clearances: 0.3, blocks: 0.1 },
} as const;
/** Multiplicador de centros de los puestos de banda (laterales, carrileros y extremos). */
export const QUICK_WIDE_CROSSES = 2.2;
/** Acierto en el pase de un jugador de nivel 12 y cuánto cambia por punto de pase. */
export const QUICK_PASS_OK = { base: 0.8, perPoint: 0.015, min: 0.55, max: 0.95 } as const;
/** Centros que llegan a un compañero (base y por punto de centro). */
export const QUICK_CROSS_OK = { base: 0.27, perPoint: 0.012 } as const;
/** Duelos aéreos ganados: base y por punto de juego aéreo (cabeza + salto). */
export const QUICK_AERIAL_WON = { base: 0.5, perPoint: 0.025 } as const;
/** Tiros a puerta: proporción base y cuánto cambia por punto de definición. */
export const QUICK_ON_TARGET = { base: 0.34, perPoint: 0.015 } as const;
/** xG medio por tiro de un delantero de nivel 12. */
export const QUICK_XG_PER_SHOT = 0.11;
/** Paradas que hace un portero por cada gol esperado del rival (calibrado con el motor completo). */
export const QUICK_SAVES_PER_XG = 2.1;

// ── Rendimiento físico (los dos motores) ────────────────────────────────────

/**
 * Metros por 90 minutos de un jugador medio (12) en cada puesto: distancia total, a alta
 * intensidad (HSR, >19,8 km/h) y en sprint (>25,2 km/h). Referencia: datos de seguimiento de
 * las grandes ligas (un centrocampista recorre unos 11,5 km; un central, unos 10). Algo por encima porque el jugador
 * medio del mundo generado está por debajo de 12.
 */
export const PHYSICAL_BASE: Record<Position, { distance: number; hsr: number; sprint: number }> = {
  GK: { distance: 5700, hsr: 60, sprint: 5 },
  CB: { distance: 10500, hsr: 480, sprint: 160 },
  LB: { distance: 11250, hsr: 900, sprint: 340 },
  RB: { distance: 11250, hsr: 900, sprint: 340 },
  DM: { distance: 11750, hsr: 620, sprint: 160 },
  CM: { distance: 12100, hsr: 720, sprint: 200 },
  LM: { distance: 11650, hsr: 950, sprint: 380 },
  RM: { distance: 11650, hsr: 950, sprint: 380 },
  AM: { distance: 11650, hsr: 780, sprint: 260 },
  LW: { distance: 11250, hsr: 1000, sprint: 420 },
  RW: { distance: 11250, hsr: 1000, sprint: 420 },
  ST: { distance: 10700, hsr: 850, sprint: 330 },
};
/** Cuánto cambia cada medida por punto de atributo respecto a 12 (proporción). */
export const PHYSICAL_K = {
  distance: { workRate: 0.012, stamina: 0.01, naturalFitness: 0.004 },
  hsr: { pace: 0.03, workRate: 0.015 },
  sprint: { pace: 0.05, workRate: 0.01 },
} as const;
/** Efecto de la táctica (presión y ritmo, 0..1, centrados en 0,5) sobre distancia y alta intensidad. */
export const PHYSICAL_TACTIC = { distance: 0.06, hsr: 0.12 } as const;
/** Metros medios de cada carrera a alta intensidad y de cada sprint. */
export const HSR_RUN_M = 17;
export const SPRINT_RUN_M = 24;
/** Velocidad máxima (km/h) = base + k × velocidad + k × agilidad, con ruido ± noise. */
export const TOP_SPEED = { base: 24, pace: 0.35, agility: 0.15, noise: 0.6, gk: -3 } as const;
/** Bajón de sprints de la 1.ª a la 2.ª parte: base, por punto de resistencia y de forma natural, y ruido. */
export const SECOND_HALF_DROP = { base: 0.12, stamina: 0.012, naturalFitness: 0.006, noise: 0.08 } as const;
/**
 * Duelos aéreos por 90 minutos que no salen de centros (balones largos, saques de puerta y de
 * banda) en cada puesto; el motor solo juega los centros, así que estos se añaden en los dos
 * motores. Referencia: un central disputa unos 5 por partido, un delantero centro unos 6.
 */
export const AERIAL_DUELS: Record<Position, number> = {
  GK: 0.3, CB: 3.4, LB: 1.6, RB: 1.6, DM: 2.2, CM: 1.6, LM: 1.2, RM: 1.2, AM: 1.2, LW: 1.0, RW: 1.0, ST: 4.2,
};
/** Duelos aéreos ganados: base y por punto de juego aéreo sobre 12 (y entre qué límites). */
export const AERIAL_WIN = { base: 0.5, perPoint: 0.03, min: 0.15, max: 0.85 } as const;

/** Minutos para contar un partido como completo al medir el bajón entre partes. */
export const FULL_MATCH_MINUTES = 85;

/**
 * Motor rápido: peso de cada posición natural para marcar los goles de jugada (los penaltis van al
 * lanzador, QUICK_PENALTY_GOAL_SHARE; la estrella del once pesa más, QUICK_SCORE_STAR). Calibrado con
 * datos reales de las 5 grandes ligas 2010-11 a 2025-26 (80 temporadas): el máximo goleador de cada liga
 * marca una mediana de 28 goles (P10 21, P75 31, P90 36) y 6 de 80 llegaron a 40 (Messi, Cristiano,
 * Suárez, Lewandowski). En 4 mundos × 3 temporadas: mediana 28,5 (P10 23, P75 32, P90 35, máx. 42).
 */
export const QUICK_SCORE_WEIGHT: Record<Position, number> = { ST: 3, LW: 2.6, RW: 2.6, AM: 2.2, LM: 1.6, RM: 1.6, CM: 1.1, DM: 0.5, CB: 0.6, LB: 0.4, RB: 0.4, GK: 0 };
/** Cuánto pesa el remate en la elección del goleador: base + remate × perPoint (remate 10 → 0,9; 18 → 1,3). */
export const QUICK_SCORE_FINISHING = { base: 0.4, perPoint: 0.05 } as const;
/**
 * Motor rápido: parte de los goles que son de penalti y marca el lanzador designado. Real: 7,9 % en la
 * Premier League 2023-24 (The Analyst/Opta) y más del 13,5 % en LaLiga 2019-21 (Driblab).
 */
export const QUICK_PENALTY_GOAL_SHARE = 0.1;
/**
 * Motor rápido: el equipo juega para su estrella. El peso para marcar se multiplica por
 * exp(QUICK_SCORE_STAR × (nivel del jugador − media del once)) cuando está por encima de la media.
 * Es lo que crea los fenómenos (temporadas de 40+ goles): el crack de un superequipo o la estrella que
 * destaca muy por encima de un equipo modesto, sin marcar a nadie como «fenómeno» a mano.
 */
export const QUICK_SCORE_STAR = 0.42;
/**
 * Hasta dónde cuenta lo que destaca la estrella (niveles sobre la media del once): más allá, los
 * rivales lo marcan más y ya no remata más. En el mundo inicial la mayor diferencia es 1,7; sin
 * este tope, las diferencias se abrían con los años y la Bota de Oro subía sola.
 */
export const QUICK_SCORE_STAR_MAX_GAP = 2;
/**
 * Parte máxima de las ocasiones del equipo (sin contar penaltis) que se lleva un solo jugador en
 * un partido. El récord real es Messi en la Liga 2011-12: 40 goles sin penalti de unos 100 del
 * Barcelona (≈ 40 %). Con un tope de 0,36 por partido, la suerte de una temporada aún puede
 * llevar a una estrella hasta el récord, pero no a 60 goles en un equipo de 118.
 */
export const QUICK_SCORE_MAX_SHARE = 0.36;
