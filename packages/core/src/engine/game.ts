// Bucle de juego: avanzar un día procesa convocatorias, amistosos, partidos del día y
// el cambio de temporada (1 de julio). El estado vive en `world`; `Game` añade índices
// en memoria que se reconstruyen al cargar.
//
// Orden del día: `world.meta.today` es siempre el día abierto, el que está por jugarse.
// Primero llegan las órdenes del jugador (fase `commands`: `applyCommand` entre avances,
// con la fecha de ese día) y después `advanceDay` simula el día con ellas ya aplicadas
// (la alineación del día de partido incluida) y abre el siguiente.

import type { Ctx } from "../competition/build";
import { scheduleFriendlies, tournamentStart } from "../competition/international";
import { tryAdvance } from "../competition/progress";
import { TeamSchedule } from "../competition/schedule";
import { windowsOf } from "../competition/seasonPlan";
import { callUps, generateWorld, type GenerateOptions } from "../gen/world";
import { applyReport } from "../match/apply";
import { simulateWithInterventions } from "../match/engine";
import { buildMatchInput } from "../match/lineup";
import { playMatch, type EngineMode, type PlayedMatch } from "../match/play";
import { updateElo } from "../match/quick";
import type { MatchInput, MatchReport } from "../match/types";
import type { Intervention } from "../types/tactics";
import { dateOf, seasonStartDay } from "../time/calendar";
import { dailyDevelopment } from "../development/tick";
import { monthlyScouting } from "../development/scouting";
import { dailyAwards } from "../media/awards";
import { monthlyRetirementCheck } from "../development/retirement";
import { dailyEconomy, economyAfterClose, economyBeforeClose, economySeasonStart } from "../economy";
import { dailyMedia } from "../media";
import { managerOf } from "../social/store";
import { dailySocial, monthlyMemoryPrune } from "../social";
import type { Match, World } from "../types/domain";
import type { GameDay } from "../types/ids";
import { matchSeedPath, worldRng } from "../world/rng";
import { drainPhase, drainRemaining } from "../events/waves";
import { inStep } from "../events/log";
import type { RuleKey } from "../events/types";
import { buildSeason, closeSeason } from "./season";

export interface Game {
  world: World;
  ctx: Ctx;
  /** Motor de partido: "auto" (por LOD), o forzar uno (simulaciones de balance). */
  engine: EngineMode;
  /** Partido que el usuario está jugando en directo (aún sin resultado en el mundo). */
  live: LiveSession | null;
}

/**
 * Partido en directo. El mundo no cambia hasta `finishLive`: mientras tanto el partido se
 * puede simular las veces que haga falta con las intervenciones acumuladas (es determinista,
 * así que lo ya visto nunca cambia) y el usuario puede intervenir en cualquier pausa.
 */
export interface LiveSession {
  match: Match;
  input: MatchInput;
  interventions: Intervention[];
}

/** Envuelve un mundo (recién generado o cargado) con sus índices en memoria. */
export function openGame(world: World, engine: EngineMode = "auto"): Game {
  return { world, ctx: { world, schedule: TeamSchedule.fromWorld(world), clashes: 0 }, engine, live: null };
}

/** Genera un mundo nuevo y crea el calendario de su primera temporada. */
export function newGame(opts: GenerateOptions, engine: EngineMode = "auto"): Game {
  const game = openGame(generateWorld(opts), engine);
  inStep(game.world, "season", { kind: "rule", rule: "season.build" }, () => buildSeason(game.ctx, game.world.meta.season));
  // El día de creación queda cerrado: se abre el primer día jugable para las órdenes.
  game.world.meta.today = (game.world.meta.today + 1) as GameDay;
  return game;
}

/** Goles acumulados de la eliminatoria antes de este partido, vistos desde su local. */
function aggregateBefore(world: World, m: Match): [number, number] | undefined {
  const tie = world.competitions[m.competitionId]?.stages[m.stage]?.rounds[m.round]?.ties?.find((t) => t.matchIds.includes(m.id));
  if (!tie) return undefined;
  let h = 0;
  let a = 0;
  for (const id of tie.matchIds) {
    if (id === m.id) continue;
    const other = world.matches[id];
    if (!other?.result) continue;
    h += other.home === m.home ? other.result.home : other.result.away;
    a += other.home === m.home ? other.result.away : other.result.home;
  }
  return [h, a];
}

export interface AdvanceOptions {
  /** Partidos de los que se quieren fotogramas para el visor (o todos con `true`). */
  frames?: boolean | ReadonlySet<string>;
  /** Partido que se reserva para jugarlo en directo (motor completo) en lugar de simularlo. */
  live?: string;
}

/**
 * Avanza un día. Devuelve los partidos jugados (con su informe completo).
 *
 * El día corre por fases en un orden fijo (`PHASES`, inventario R2 de la 6C.1) y cada paso lo
 * hace dentro de su contexto causal: lo que emite lleva la fase y la regla (o la entrada del
 * calendario) que lo causó. Con un partido en directo el día se suspende al terminar `matches`
 * y lo reanuda `finishLive` (R4): el resto del día ya ve el resultado del partido.
 */
export function advanceDay(game: Game, opts: AdvanceOptions = {}): PlayedMatch[] {
  const { world, ctx } = game;
  // Un partido en directo sin terminar se cierra con las intervenciones que tenga (y su día).
  if (game.live) finishLive(game);
  // El día abierto ya recibió las órdenes del jugador; ahora se simula.
  const day = world.meta.today;
  const rule = (r: RuleKey) => ({ kind: "rule" as const, rule: r });
  // Se cierra la ventana de órdenes: desde aquí, lo que reaccione en `commands` es del día siguiente.
  drainPhase(world, "commands");

  if (day === seasonStartDay(world.meta.season + 1)) {
    inStep(world, "season", rule("season.rollover"), () => {
      // Economía (Fase 6A): bonus, cedidos y vencimientos con las estadísticas aún vivas.
      const appsMet = economyBeforeClose(world, world.meta.season, (day - 1) as GameDay);
      const record = closeSeason(ctx, world.meta.season);
      economyAfterClose(world, world.meta.season, record, day, appsMet);
      world.meta.season += 1;
      buildSeason(ctx, world.meta.season);
      economySeasonStart(world);
    });
  }
  // Gala de premios (si toca hoy).
  inStep(world, "season", rule("media.awards"), () => dailyAwards(world, day));
  drainPhase(world, "season");

  // Desarrollo mensual de los jugadores, repartido por días (cada uno en el suyo).
  inStep(world, "development", rule("development.daily"), () => dailyDevelopment(world, day));
  // Trabajo de los ojeadores, retiradas y poda de recuerdos, el primer día de cada mes.
  if (dateOf(day).d === 1) {
    inStep(world, "development", rule("development.scouting"), () => monthlyScouting(world, day));
    inStep(world, "development", rule("development.retirementReview"), () => monthlyRetirementCheck(world, day));
    inStep(world, "development", rule("social.memoryPrune"), () => monthlyMemoryPrune(world, day));
  }
  drainPhase(world, "development");

  // Convocatorias y amistosos al abrirse una ventana FIFA; convocatorias antes de un torneo.
  const season = world.meta.season;
  for (const w of windowsOf(season)) {
    if (w.monday !== day) continue;
    inStep(world, "schedule", rule("schedule.internationalWindow"), () => {
      callUps(world);
      scheduleFriendlies(ctx, season, w.matchdays[0], "intl1");
      scheduleFriendlies(ctx, season, w.matchdays[1], "intl2");
    });
  }
  if (day === tournamentStart(season + 1) - 10) inStep(world, "schedule", rule("schedule.tournamentCallUps"), () => callUps(world));
  drainPhase(world, "schedule");

  // Partidos del día: motor completo por zonas o modelo rápido según el LOD.
  const ratings = new Map<string, number>();
  const played: PlayedMatch[] = [];
  for (const id of ctx.schedule.matchesOn(day)) {
    const m = world.matches[id];
    if (!m || m.result) continue;
    if (opts.live === m.id) {
      // Preparar el directo es trabajo del partido: va en su paso del calendario, como el resto.
      const input = inStep(world, "matches", { kind: "schedule", slot: `fixture:${m.id}` }, () => buildMatchInput(world, m, aggregateBefore(world, m)));
      game.live = { match: m, input, interventions: [] };
      continue;
    }
    inStep(world, "matches", { kind: "schedule", slot: `fixture:${m.id}` }, () => {
      const frames = opts.frames === true || (typeof opts.frames === "object" && opts.frames.has(m.id));
      const aggregate = aggregateBefore(world, m);
      const playOpts: Parameters<typeof playMatch>[3] = { mode: game.engine, frames, ratings };
      if (aggregate) playOpts.aggregate = aggregate;
      played.push(playMatch(world, m, worldRng(world).fork(matchSeedPath(world, m)), playOpts));
      const comp = world.competitions[m.competitionId];
      if (comp) tryAdvance(ctx, comp);
    });
  }
  // Con un partido en directo el día se suspende aquí: lo reanuda `finishLive`.
  if (!game.live) afterMatches(game, day);
  return played;
}

/** Fases del día posteriores a los partidos, y cierre: se abre el día siguiente. */
function afterMatches(game: Game, day: GameDay): void {
  const { world } = game;
  // La fase de partidos cierra aquí (y no antes): con un partido en directo, su resultado entra
  // en `finishLive` y sus suscriptores lo reciben el mismo día.
  drainPhase(world, "matches");
  // Vestuario de los clubes dirigidos por humanos (dinámicas de ego, grafo semanal, promesas).
  inStep(world, "social", { kind: "rule", rule: "social.daily" }, () => dailySocial(world, day));
  drainPhase(world, "social");
  inStep(world, "media", { kind: "rule", rule: "media.daily" }, () => dailyMedia(world, day));
  drainPhase(world, "media");
  inStep(world, "economy", { kind: "rule", rule: "economy.daily" }, () => dailyEconomy(world, day));
  // Economía y las fases que aún no tienen pasos propios (mercado, información, decisiones,
  // resolución, cierre): barrera de cada una antes de abrir el día siguiente.
  drainRemaining(world, "economy");
  world.meta.today = (day + 1) as GameDay;
}

export function advanceDays(game: Game, days: number): void {
  for (let i = 0; i < days; i++) advanceDay(game);
}

/** Avanza hasta el inicio de la temporada `n` temporadas después. */
export function advanceSeasons(game: Game, seasons: number): void {
  const target = seasonStartDay(game.world.meta.season + seasons);
  while (game.world.meta.today <= target) advanceDay(game);
}

/** Simula el partido en directo con las intervenciones hechas hasta ahora (no toca el mundo). */
export function liveReport(game: Game, frames = true): MatchReport {
  const live = game.live;
  if (!live) throw new Error("No hay partido en directo");
  return simulateWithInterventions(live.input, worldRng(game.world).fork(live.input.seedPath), { frames }, live.interventions).report;
}

/**
 * Intervención del técnico en una pausa. Debe ser en el mismo punto o después de la última
 * (no se puede volver atrás). Devuelve la clave del error si no se puede aplicar.
 */
export function liveIntervene(game: Game, iv: Intervention): { ok: true } | { ok: false; error: string } {
  const live = game.live;
  if (!live) return { ok: false, error: "error.noLiveMatch" };
  // Sancionado sin banquillo: los cambios los hace el segundo entrenador según el plan.
  const mgr = managerOf(game.world, iv.side === 0 ? live.match.home : live.match.away);
  if (mgr && (game.world.media.touchlineBans[mgr.id] ?? 0) > 0) return { ok: false, error: "error.touchlineBan" };
  const last = live.interventions.at(-1);
  if (last && iv.step < last.step) return { ok: false, error: "error.pastStep" };
  const list = [...live.interventions, iv];
  const { errors } = simulateWithInterventions(live.input, worldRng(game.world).fork(live.input.seedPath), {}, list);
  const error = errors.at(-1);
  if (error) return { ok: false, error };
  live.interventions = list;
  return { ok: true };
}

/**
 * Cierra el partido en directo: el resultado pasa al mundo y la competición avanza, en la fase
 * `matches` del día suspendido. Después corre el resto del día y se abre el siguiente.
 */
export function finishLive(game: Game): PlayedMatch {
  const live = game.live;
  if (!live) throw new Error("No hay partido en directo");
  game.live = null;
  const m = live.match;
  const report = simulateWithInterventions(live.input, worldRng(game.world).fork(live.input.seedPath), {}, live.interventions).report;
  inStep(game.world, "matches", { kind: "schedule", slot: `fixture:${m.id}` }, () => {
    applyReport(game.world, m, report, "full");
    updateElo(game.world, m);
    const comp = game.world.competitions[m.competitionId];
    if (comp) tryAdvance(game.ctx, comp);
  });
  if (game.world.meta.today === m.day) afterMatches(game, m.day);
  return { match: m, engine: "full", report, input: live.input };
}
