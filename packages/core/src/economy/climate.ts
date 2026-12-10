// Clima del club (Fase 6A, decisión del usuario): una crisis no es solo de dinero. Cada semana se
// mira la presión de cuatro frentes —resultados, afición, estrellas descontentas y dinero— y se
// contagian: los malos resultados enfadan a la afición, la afición enfadada protesta y presiona a
// la directiva y al vestuario, las estrellas descontentas quieren irse y una crisis larga acaba
// con el técnico o en ventas. Todo deja evento (prensa), correo y huella.

import {
  AI_FAN_RESULT, AI_STAR_REQUEST_P, CLIMATE_EXIT, CLIMATE_LEVELS, FAN_EXPECTATION, CLIMATE_PRESSURE, CRISIS_EFFECTS, FAN_REVERT, PROTEST, STAR_COUNT, STAR_UNHAPPY_MORALE,
} from "../config/economy";
import { groupTable } from "../competition/standings";
import { currentAbility } from "../player/ability";
import { notify } from "../social/store";
import type { Club, Player, World } from "../types/domain";
import { CLIMATE_FRONTS, type ClimateFront, type ClubClimate } from "../types/economy";
import type { ClubId, GameDay } from "../types/ids";
import { clamp, round } from "../util/math";
import { worldRng } from "../world/rng";
import { fanMood } from "./finance";

const SEGMENTS = ["ultras", "members", "casual", "international"] as const;

/** Resultados oficiales de cada club en los últimos `days` días (el más reciente al final). */
function recentResults(world: World, day: GameDay, days: number): Map<string, ("W" | "D" | "L")[]> {
  const out = new Map<string, ("W" | "D" | "L")[]>();
  const list = Object.values(world.matches)
    .filter((m) => m.result && m.day <= day && m.day > day - days && world.competitions[m.competitionId]?.kind !== "friendly")
    .sort((a, b) => a.day - b.day || a.id.localeCompare(b.id));
  for (const m of list) {
    const r = m.result!;
    for (const [team, gf, ga] of [[m.home, r.home, r.away], [m.away, r.away, r.home]] as const) {
      const res = gf > ga ? "W" : gf < ga ? "L" : "D";
      const l = out.get(team);
      if (l) l.push(res);
      else out.set(team, [res]);
    }
  }
  return out;
}

/** Las mejores de la plantilla (por nivel). */
function starsOf(world: World, club: Club): Player[] {
  return club.squad.map((id) => world.players[id]!).filter(Boolean)
    .sort((a, b) => currentAbility(b) - currentAbility(a) || a.id.localeCompare(b.id)).slice(0, STAR_COUNT);
}

const unhappy = (world: World, p: Player) => p.transferRequest !== undefined || p.state.morale < STAR_UNHAPPY_MORALE || world.economy.listed[p.id] !== undefined;

/** Clima de un club (o calma si no hay registro). */
export function climateOf(world: World, club: ClubId): ClubClimate | undefined {
  return world.economy.climate[club];
}

/** Revisión semanal del clima de todos los clubes de liga. */
export function weeklyClimate(world: World, day: GameDay): void {
  const week = recentResults(world, day, 7);
  const month = recentResults(world, day, 35);
  const rng = worldRng(world).fork(`climate/${day}`);
  for (const lid of Object.keys(world.leagues).sort()) {
    const league = world.leagues[lid]!;
    const comp = league.currentCompetition ? world.competitions[league.currentCompetition] : undefined;
    const table = comp ? groupTable(world, comp.id, 0, comp.participants) : [];
    const posOf = new Map(table.map((r, i) => [r.team as string, { pos: i + 1, played: r.played }] as const));
    for (const id of [...league.clubs].sort()) {
      const club = world.clubs[id];
      if (!club) continue;
      const managed = !!world.dressing[id];
      const st = posOf.get(id);
      const expected = world.economy.expected[id];
      const gap = st && expected !== undefined && st.played >= 4 ? (st.pos - expected) / Math.max(1, table.length) : 0;
      // 1) La afición: los clubes del juego reaccionan a los resultados de la semana (los humanos ya lo hacen partido a partido);
      //    todas comparan la tabla con lo que esperaban y vuelven poco a poco a su ánimo normal.
      for (const seg of SEGMENTS) {
        const k = seg === "ultras" ? 1.5 : seg === "international" ? 0.5 : 1;
        let mood = club.fanBase[seg].mood;
        if (!managed) for (const r of week.get(id) ?? []) mood += AI_FAN_RESULT[r === "W" ? "win" : r === "D" ? "draw" : "loss"] * k;
        mood -= FAN_EXPECTATION * gap * k;
        mood -= FAN_REVERT * mood;
        club.fanBase[seg].mood = round(clamp(mood, -1, 1), 3);
      }
      // 2) Presión de cada frente.
      const losses = (month.get(id) ?? []).slice(-5).filter((r) => r === "L").length;
      const stars = starsOf(world, club);
      const pressure: Record<ClimateFront, number> = {
        results: round(clamp(Math.max(0, gap) / CLIMATE_PRESSURE.resultsGap * 0.7 + (losses / CLIMATE_PRESSURE.recentLosses) * 0.4, 0, 1), 3),
        fans: round(clamp(fanMood(club) / CLIMATE_PRESSURE.fansMood, 0, 1), 3),
        stars: round(clamp(stars.filter((p) => unhappy(world, p)).length / CLIMATE_PRESSURE.starsUnhappy, 0, 1), 3),
        money: (() => {
          const s = world.economy.accounts[id]?.stress;
          return s === "crisis" ? 1 : s === "tight" ? CLIMATE_PRESSURE.moneyTight : 0;
        })(),
      };
      const total = CLIMATE_FRONTS.reduce((s, f) => s + pressure[f], 0);
      const sorted = [...CLIMATE_FRONTS].sort((a, b) => pressure[b] - pressure[a] || a.localeCompare(b));
      const severe = pressure[sorted[0]!] >= CLIMATE_LEVELS.severe && pressure[sorted[1]!] >= CLIMATE_LEVELS.serious;
      const prev = world.economy.climate[id];
      const stays = prev?.level === "crisis" && total >= CLIMATE_EXIT;
      const level: ClubClimate["level"] = total >= CLIMATE_LEVELS.crisis || severe || stays ? "crisis" : total >= CLIMATE_LEVELS.tense ? "tense" : "calm";
      const causes = sorted.filter((f) => pressure[f] >= CLIMATE_LEVELS.serious);
      const c: ClubClimate = { level, since: prev && prev.level === level ? prev.since : day, pressure, causes };
      if (prev?.lastProtest !== undefined) c.lastProtest = prev.lastProtest;
      // Solo se guarda lo que no es calma (o lo que acaba de calmarse, para avisar).
      if (level === "calm" && (!prev || prev.level === "calm")) delete world.economy.climate[id];
      else world.economy.climate[id] = c;
      transitions(world, club, prev, c, day);
      consequences(world, club, c, stars, day, rng.fork(id));
    }
  }
}

/** Cambios de nivel: la crisis empieza o se acaba (evento para la prensa y correo al humano). */
function transitions(world: World, club: Club, prev: ClubClimate | undefined, c: ClubClimate, day: GameDay): void {
  const was = prev?.level ?? "calm";
  if (c.level === "crisis" && was !== "crisis") {
    world.events.push({ day, type: "club.climateCrisis", data: { club: club.id, causes: c.causes.join(",") } });
    if (world.dressing[club.id]) notify(world, day, club.id, "clubCrisis", { dynamic: c.causes[0] ?? "results" });
  } else if (was === "crisis" && c.level !== "crisis") {
    world.events.push({ day, type: "club.climateCalm", data: { club: club.id } });
    if (world.dressing[club.id]) notify(world, day, club.id, "crisisOver");
  }
}

/** Lo que hace la crisis cada semana: protestas, vestuario tocado y estrellas que quieren irse. */
function consequences(world: World, club: Club, c: ClubClimate, stars: Player[], day: GameDay, rng: ReturnType<typeof worldRng>): void {
  const managed = !!world.dressing[club.id];
  // La afición enfadada protesta: pitadas y pancartas (y los ultras se calientan más).
  if (c.pressure.fans >= PROTEST.pressure && (c.lastProtest === undefined || day - c.lastProtest >= PROTEST.everyDays)) {
    c.lastProtest = day;
    if (world.economy.climate[club.id] !== c) world.economy.climate[club.id] = c;
    club.fanBase.ultras.mood = round(clamp(club.fanBase.ultras.mood + PROTEST.ultrasMood, -1, 1), 3);
    world.events.push({ day, type: "fans.protest", data: { club: club.id, against: c.pressure.results >= CLIMATE_LEVELS.serious ? "results" : c.pressure.stars >= CLIMATE_LEVELS.serious ? "players" : "board" } });
    if (managed) notify(world, day, club.id, "fanProtest");
  }
  if (c.level !== "crisis") return;
  if (managed) {
    // El vestuario lo nota: baja la moral y a las estrellas ambiciosas les pica quedarse.
    for (const id of club.squad) {
      const p = world.players[id];
      if (!p) continue;
      p.state.morale = round(clamp(p.state.morale + CRISIS_EFFECTS.morale, -1, 1), 3);
    }
    for (const p of stars) {
      if (p.psych.ambition > 0.6) p.state.tensions.statusGap = round(Math.min(1, (p.state.tensions.statusGap ?? 0) + CRISIS_EFFECTS.starTension), 4);
    }
    const b = world.economy.boards[club.id];
    if (b) b.confidence = round(clamp(b.confidence + CRISIS_EFFECTS.board, -1, 1), 3);
  } else {
    // En un club del juego, una estrella ambiciosa puede pedir salir (y el club la pone a la venta).
    for (const p of stars) {
      if (p.transferRequest !== undefined || p.psych.ambition < 0.6 || !p.contract || p.contract.clubId !== club.id) continue;
      if (!rng.chance(AI_STAR_REQUEST_P * (0.5 + p.psych.ambition))) continue;
      p.transferRequest = day;
      world.economy.listed[p.id] ??= day;
      world.events.push({ day, type: "player.transferRequest", data: { player: p.id, club: club.id, reason: "crisis" } });
    }
  }
}
