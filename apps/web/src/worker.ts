// Web Worker que hospeda el juego (GameHost). Todo el estado vive aquí.

import {
  advanceDay, submitCommand, contractView, contractStanceView, currencyOf, emptyInbox, interruptingDecisions, decisionKey, clubOptionsView, commitmentsView, competitionResultsView, dressingRoomView, gossipView, inboxView, managersView, playerSocialView, playerName, playerDevelopmentView, finishLive, hashValue, liveIntervene, liveReport, simulateWithInterventions, worldRng, leagueOptions, leagueTableView, newGame, squadView, tacticsView,
  teamFixturesView, teamRef, topScorersView, pressView, narrativesView, feedView, disciplineView, matchControversiesView, fansView, clubEconomyView, marketView, careerView, decisionsView, analyticsView, compareView, playerSearch, awardsView, type Game, type GenerateOptions, type Match, type MatchReport,
  type MatchInput, type TeamId, type SessionInbox,
} from "@tf/core";
import type { Api, Request, Response, Summary, WatchedMatch } from "./protocol";

let game: Game | null = null;
/**
 * Bandeja de comandos de la sesión (token de la UI → comando y respuesta). Fuera del mundo y de
 * su hash; cuando haya guardado (Fase 7) va en el bloque de sesión, en la misma transacción.
 */
let inbox: SessionInbox = emptyInbox();
let played = 0;
let lastWatched: WatchedMatch | null = null;

function need(): Game {
  if (!game) throw new Error("No hay partida");
  return game;
}

function summary(stoppedBy?: Summary["stoppedBy"]): Summary {
  const g = need();
  const s: Summary = { seed: g.world.meta.seed, today: g.world.meta.today, season: g.world.meta.season, real: g.world.meta.dataPack === "real", played };
  if (stoppedBy) s.stoppedBy = stoppedBy;
  return s;
}

/**
 * Avance de varios días que se detiene si aparece una decisión nueva que caduca sola (una oferta
 * por un jugador, una oferta de trabajo…): así no se pasa sin verla. `done` dice si ya se llegó.
 */
function advanceWatching(maxDays: number, done: (played: ReturnType<typeof step>) => boolean): Summary {
  const w = need().world;
  const mgr = me();
  const seen = new Set(mgr ? interruptingDecisions(w, mgr).map(decisionKey) : []);
  for (let i = 0; i < maxDays; i++) {
    const list = step();
    if (done(list)) break;
    if (!mgr) continue;
    const fresh = interruptingDecisions(w, mgr).find((d) => !seen.has(decisionKey(d)));
    if (fresh) {
      const s: NonNullable<Summary["stoppedBy"]> = { kind: fresh.kind };
      if (fresh.player) s.player = fresh.player.name;
      if (fresh.club) s.club = fresh.club.name;
      return summary(s);
    }
  }
  return summary();
}

function step(live?: string) {
  const list = advanceDay(need(), live ? { live } : {});
  played += list.length;
  return list;
}

/** El técnico humano de la partida (uno por ahora). */
function me() {
  return Object.keys(need().world.managers).sort()[0] ?? "";
}

/** Equipo del usuario en el partido en directo. */
let liveTeam: TeamId | null = null;

function colorDistance(a: string, b: string): number {
  const rgb = (h: string) => {
    const x = h.replace("#", "");
    const full = x.length === 3 ? x.split("").map((c) => c + c).join("") : x;
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) || 0);
  };
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  return Math.hypot(r1! - r2!, g1! - g2!, b1! - b2!);
}

function toWatched(m: Match, report: MatchReport, input: MatchInput | undefined, engine: "full" | "quick", live: boolean): WatchedMatch {
  const w = need().world;
  const names: Record<string, string> = {};
  const add = (id: string) => (names[id] ??= playerName(w, id));
  for (const line of report.players) add(line.id);
  for (const id of [...report.lineups[0], ...report.lineups[1]]) add(id);
  const squads: WatchedMatch["squads"] = [[], []];
  if (input) {
    [input.home, input.away].forEach((sheet, side) => {
      for (const [list, bench] of [[sheet.xi, false], [sheet.bench, true]] as const) {
        for (const p of list) {
          add(p.id);
          squads[side]!.push({ id: p.id, position: p.position, bench });
        }
      }
    });
  }
  const colors = (team: string, fallback: [string, string]): [string, string] => {
    const c = w.clubs[team]?.colors;
    return c ? [c.primary, c.secondary] : fallback;
  };
  const home = colors(m.home, ["#d32f2f", "#ffffff"]);
  const away = colors(m.away, ["#1565c0", "#ffffff"]);
  // Si los colores principales se parecen, el visitante juega con su segundo color.
  const awayColor = colorDistance(home[0], away[0]) < 120 ? (colorDistance(home[0], away[1]) < 120 ? "#ffffff" : away[1]) : away[0];
  const side = liveTeam === m.home ? 0 : liveTeam === m.away ? 1 : null;
  return {
    fixture: {
      id: m.id, day: m.day, competitionKey: w.competitions[m.competitionId]?.nameKey ?? "",
      home: teamRef(w, m.home), away: teamRef(w, m.away), score: report.score, engine,
      ...(report.pens ? { pens: report.pens } : {}),
    },
    report,
    engine,
    names,
    colors: [home[0], awayColor],
    live,
    side,
    squads,
    interventions: report.interventions ?? [],
  };
}

function liveWatched(): WatchedMatch {
  const g = need();
  const live = g.live!;
  return toWatched(live.match, liveReport(g, true), live.input, "full", true);
}

/** Fotogramas del partido cerrado: se vuelve a simular con las mismas intervenciones (determinista). */
function liveReportOf(input: MatchInput, report: MatchReport): MatchReport {
  const g = need();
  return simulateWithInterventions(input, worldRng(g.world).fork(input.seedPath), { frames: true }, report.interventions ?? []).report;
}

async function loadReal(): Promise<Pick<GenerateOptions, "players" | "leagues">> {
  // Solo bajo demanda: el paquete real nunca entra en la carga por defecto (regla 7).
  const mod = await import("./real");
  return mod.loadCurrentRealData();
}

const handlers: { [M in keyof Api]: (args: Parameters<Api[M]>[0]) => ReturnType<Api[M]> | Promise<ReturnType<Api[M]>> } = {
  async newGame({ seed, real }) {
    const opts: GenerateOptions = { seed };
    if (real) Object.assign(opts, { dataPack: "real" as const }, await loadReal());
    game = newGame(opts);
    inbox = emptyInbox();
    played = 0;
    lastWatched = null;
    return summary();
  },
  summary: () => summary(),
  advance({ days }) {
    // Un solo día avanza siempre; varios se detienen ante una decisión nueva.
    if (days <= 1) {
      step();
      return summary();
    }
    return advanceWatching(days, () => false);
  },
  advanceToMatch({ team }) {
    const w = need().world;
    return advanceWatching(400, (list) =>
      list.some((p) => p.match.home === team || p.match.away === team)
      || !Object.values(w.matches).some((m) => !m.result && (m.home === team || m.away === team)));
  },
  startLive({ match, team }) {
    const g = need();
    const w = g.world;
    const m = w.matches[match];
    if (!m || m.result) return null;
    liveTeam = team;
    // El día del partido es el día abierto cuando se juega: antes se aplican las órdenes.
    while (w.meta.today < m.day) step();
    if (w.meta.today === m.day) step(match);
    if (g.live?.match.id !== match) return null;
    lastWatched = liveWatched();
    return lastWatched;
  },
  intervene({ step: at, side, change }) {
    const r = liveIntervene(need(), { step: at, side, change });
    if (!r.ok) return r;
    lastWatched = liveWatched();
    return { ok: true, match: lastWatched };
  },
  finishLive() {
    const g = need();
    if (!g.live) return lastWatched;
    const input = g.live.input;
    const p = finishLive(g);
    played++;
    // Repetición con fotogramas del partido ya cerrado (idéntico a lo que se vio).
    lastWatched = toWatched(p.match, liveReportOf(input, p.report), input, "full", false);
    return lastWatched;
  },
  lastWatched: () => lastWatched,
  leagues: () => leagueOptions(need().world),
  table: ({ competition }) => leagueTableView(need().world, competition),
  results: ({ competition }) => competitionResultsView(need().world, competition),
  scorers: ({ competition }) => topScorersView(need().world, competition),
  squad: ({ team, competition }) => squadView(need().world, team, competition),
  fixtures: ({ team }) => teamFixturesView(need().world, team, 5, 8),
  tactics: ({ team }) => tacticsView(need().world, team),
  player: ({ id }) => playerDevelopmentView(need().world, id as never),
  dressing: ({ team }) => dressingRoomView(need().world, team as never),
  inbox: ({ team }) => inboxView(need().world, team as never),
  commitments: ({ team }) => commitmentsView(need().world, team as never),
  gossip: ({ team }) => gossipView(need().world, team as never),
  playerSocial: ({ id }) => playerSocialView(need().world, id),
  contract: ({ player }) => contractView(need().world, me() as never, player as never) ?? null,
  currency: () => {
    const club = need().world.managers[me() as never]?.clubId;
    return club ? currencyOf(need().world, club) : null;
  },
  contractStance: ({ player, offer }) => contractStanceView(need().world, me() as never, player as never, offer) ?? null,
  managers: () => managersView(need().world),
  clubs: ({ league }) => clubOptionsView(need().world, league),
  press: ({ team }) => pressView(need().world, team as never),
  narratives: ({ team }) => narrativesView(need().world, team as never),
  feed: ({ team }) => feedView(need().world, team as never),
  discipline: ({ team }) => disciplineView(need().world, team as never),
  controversies: ({ match }) => matchControversiesView(need().world, match),
  fans: ({ team }) => fansView(need().world, team as never),
  clubEconomy: ({ team }) => clubEconomyView(need().world, team as never) ?? null,
  market: ({ filter }) => marketView(need().world, me(), filter),
  career: () => careerView(need().world, me()) ?? null,
  decisions: () => decisionsView(need().world, me()),
  analytics: ({ team }) => analyticsView(need().world, team as never) ?? null,
  compare: ({ team, ids, season, scope }) => {
    const w = need().world;
    if (!w.clubs[team]) return null;
    return compareView(w, team as never, ids as never[], { ...(season !== undefined ? { season } : {}), ...(scope ? { scope } : {}) });
  },
  awards: () => awardsView(need().world),
  playerSearch: ({ team, query }) => (need().world.clubs[team] ? playerSearch(need().world, team as never, query) : []),
  // Por la bandeja: un doble envío con el mismo token devuelve la misma respuesta, y con un
  // partido en directo pendiente no se acepta ninguna orden.
  command: ({ cmd, clientToken }) => submitCommand(need(), inbox, { clientToken, cmd }).result,
  hash: () => hashValue(need().world),
};

// Acceso de depuración desde la consola o desde tests de navegador: `await tf("hash", {})`.
self.onmessage = async (e: MessageEvent<Request>) => {
  const { id, method, args } = e.data;
  let res: Response;
  try {
    const fn = handlers[method] as (a: unknown) => unknown;
    res = { id, ok: true, data: await fn(args) };
  } catch (err) {
    res = { id, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  (self as unknown as Worker).postMessage(res);
};
