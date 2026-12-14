// Manifiestos de los sistemas (Arquitectura v2.1, §11 "Manifiestos que reflejan dependencias
// efectivas"). Cada parte del estado (clave de primer nivel de `World`) tiene un solo dueño.
// Un sistema declara qué estado ajeno lee y, mientras dure el código heredado, qué estado ajeno
// escribe (`legacyWrites`, con su motivo): es la deuda que la migración A5 (6D.5–6D.11) irá
// pagando al pasar esas escrituras a hechos con su reductor en el dueño.
//
// Las listas salen de lo observado con la sonda (`accessProbe.ts`) en 400 días de la semilla 123
// con un técnico humano que da órdenes, más lo que añadió `npm run sim:causality -- --manifests`
// en dos temporadas completas (premios, retiradas, asistente delegado). Las comprueba `test/manifests.test.ts` (V-MAN): una
// lectura o escritura no declarada falla. Los comandos que la simulación no ejecuta heredan el
// manifiesto de su sistema sin observarse; el test lo dice en su informe de cobertura.
//
// En el juego son objetos planos: el proxy solo existe en tests y en la simulación.

import { ACTION_TARGET } from "../commands";
import type { World } from "../types/domain";
import { EVENT_REGISTRY, type EventType } from "./registry";
import { SUBSCRIPTIONS } from "./subscriptions";
import { SYSTEMS, type RuleKey, type SystemId } from "./types";

export type WorldKey = keyof World & string;

export interface LegacyWrite {
  slice: WorldKey;
  /** Qué hace el código heredado ahí (para saber qué hecho y reductor lo sustituirán). */
  reason: string;
}

export interface SystemManifest {
  system: SystemId;
  /** Partes del estado de las que es dueño: solo sus reductores deberían escribirlas. */
  owns: WorldKey[];
  /** Estado ajeno que lee. */
  reads: WorldKey[];
  /** Estado ajeno que el código heredado escribe todavía (deuda A5). */
  legacyWrites: LegacyWrite[];
  /** Pasos del bucle que ejecuta: reglas, `fixture` o `loop` (las acciones salen de `ACTION_TARGET`). */
  steps: (RuleKey | "fixture" | "loop")[];
}

/** Estado del planificador: lo escriben `emit`, `nextId` y el libro, sea cual sea el sistema. */
export const CORE_INFRA: readonly WorldKey[] = ["events", "causal", "idCounters", "ledger"];
/** Datos compartidos de solo lectura: no cuentan como dependencia. */
export const COMMON_READS: readonly WorldKey[] = ["meta", "nations"];

export const MANIFESTS: { readonly [S in SystemId]: SystemManifest } = {
  core: {
    system: "core",
    owns: ["meta", "events", "causal", "ledger", "idCounters"],
    // El bucle mira el calendario del día, quién dirige y los partidos en directo.
    reads: ["clubs", "managers", "matches"],
    legacyWrites: [],
    steps: ["loop"],
  },
  competition: {
    system: "competition",
    owns: ["competitions", "matches", "hosts", "history", "leagues", "nationalTeams", "nations"],
    reads: ["commitments", "dressing", "memories", "relationships", "tactics", "trust"],
    legacyWrites: [
      { slice: "clubs", reason: "cierre de temporada: ascensos, descensos y reputación" },
      { slice: "economy", reason: "cierre de temporada: premios, presupuestos y cuentas nuevas" },
      { slice: "formerPlayers", reason: "cierre de temporada: los retirados pasan a exjugadores" },
      { slice: "inbox", reason: "cierre de temporada: avisos al técnico" },
      { slice: "managers", reason: "cierre de temporada: contratos y trayectoria de los técnicos" },
      { slice: "media", reason: "cierre de temporada: archivo de la prensa" },
      { slice: "meta", reason: "cierre de temporada: número de temporada" },
      { slice: "plans", reason: "cierre de temporada: planes de quien se va" },
      { slice: "players", reason: "cierre de temporada: edad, contratos, retiradas, canteranos" },
      { slice: "scouting", reason: "cierre de temporada: informes caducados" },
      { slice: "staff", reason: "cierre de temporada: contratos del cuerpo técnico" },
      { slice: "stats", reason: "cierre de temporada: estadísticas nuevas" },
    ],
    steps: ["season.build", "season.rollover", "schedule.internationalWindow", "schedule.tournamentCallUps"],
  },
  match: {
    system: "match",
    owns: ["stats", "tactics"],
    // staff: técnico y árbitro del partido; trust: autoridad del técnico humano sobre sus jugadores.
    reads: ["commitments", "managers", "salts", "staff", "trust"],
    legacyWrites: [
      { slice: "clubs", reason: "Elo y forma del club tras el partido" },
      { slice: "competitions", reason: "la competición avanza al terminar el partido (tryAdvance)" },
      { slice: "dressing", reason: "ánimo del vestuario tras el resultado" },
      { slice: "inbox", reason: "avisos del partido al técnico" },
      { slice: "matches", reason: "resultado del partido" },
      { slice: "media", reason: "acta, polémicas y expedientes del partido" },
      { slice: "memories", reason: "recuerdos del partido" },
      { slice: "nationalTeams", reason: "Elo de las selecciones" },
      { slice: "players", reason: "forma física, lesiones, sanciones y minutos" },
      { slice: "relationships", reason: "relaciones que cambian por el partido" },
    ],
    steps: ["fixture"],
  },
  development: {
    system: "development",
    owns: ["players", "plans", "scouting", "formerPlayers", "staff"],
    reads: ["clubs", "dressing", "economy", "leagues", "managers", "relationships", "tactics", "trust"],
    legacyWrites: [{ slice: "clubs", reason: "un jugador que se retira deja la plantilla" }],
    steps: ["development.daily", "development.scouting", "development.retirementReview"],
  },
  social: {
    system: "social",
    owns: ["managers", "relationships", "trust", "memories", "commitments", "inbox", "dressing", "salts"],
    reads: ["clubs", "leagues", "stats"],
    legacyWrites: [
      { slice: "clubs", reason: "tomar el mando de un club" },
      { slice: "economy", reason: "tomar el mando: directiva y proyecto del técnico" },
      { slice: "media", reason: "tomar el mando: prensa del club" },
      { slice: "players", reason: "ánimo, rol y estado de los jugadores del vestuario" },
      { slice: "staff", reason: "tomar el mando: el técnico de la IA deja el banquillo" },
    ],
    steps: ["social.daily", "social.memoryPrune"],
  },
  media: {
    system: "media",
    owns: ["media"],
    reads: ["clubs", "competitions", "dressing", "managers", "matches", "staff"],
    legacyWrites: [
      { slice: "inbox", reason: "avisos de prensa y del comité al técnico" },
      { slice: "memories", reason: "recuerdos de lo que se dijo en público" },
      { slice: "players", reason: "ánimo de los jugadores por lo publicado y sanciones" },
      { slice: "staff", reason: "premio al entrenador: reputación de un técnico de la IA" },
    ],
    steps: ["media.awards", "media.daily"],
  },
  economy: {
    system: "economy",
    owns: ["economy", "clubs"],
    reads: ["competitions", "dressing", "leagues", "managers", "matches", "media", "memories"],
    legacyWrites: [
      { slice: "inbox", reason: "avisos del mercado y la directiva al técnico" },
      { slice: "media", reason: "el asistente contesta las ruedas de prensa delegadas" },
      { slice: "memories", reason: "recuerdos de ventas, traspasos bloqueados y renovaciones del asistente" },
      { slice: "players", reason: "traspasos, contratos y salarios" },
      { slice: "staff", reason: "contratación y despido de técnicos de la IA" },
    ],
    steps: ["economy.daily"],
  },
};

/** Sistema que ejecuta un paso observado por la sonda (`command:<acción>`, una regla, `fixture` o `loop`). */
export function accessorSystem(accessor: string): SystemId | undefined {
  if (accessor.startsWith("command:")) return (ACTION_TARGET as Record<string, SystemId>)[accessor.slice(8)];
  for (const s of SYSTEMS) if ((MANIFESTS[s].steps as string[]).includes(accessor)) return s;
  return undefined;
}

/** Tipos de hecho que emite un sistema (del registro: un solo dueño por tipo). */
export function emitsOf(system: SystemId): EventType[] {
  return (Object.keys(EVENT_REGISTRY) as EventType[]).filter((t) => EVENT_REGISTRY[t].source === system).sort();
}

/** Grafo emite → suscribe entre sistemas (las aristas de un sistema a sí mismo cuentan). */
export function reactionGraph(subs = SUBSCRIPTIONS): Map<SystemId, Set<SystemId>> {
  const g = new Map<SystemId, Set<SystemId>>(SYSTEMS.map((s) => [s, new Set()]));
  for (const sub of subs) g.get(EVENT_REGISTRY[sub.type].source)!.add(sub.system);
  return g;
}

/** Ciclos permitidos del grafo de reacciones (`boundedCycle`): ninguno en la 6C.1. */
export const BOUNDED_CYCLES: readonly { systems: SystemId[]; reason: string; maxWaves: number }[] = [];
