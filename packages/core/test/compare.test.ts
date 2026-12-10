// Comparador (Fase 6A): solo jugadores conocidos; los ajenos se ven a través del ojeador.
// - Propios: datos exactos. Ajenos sin informes: no se pueden comparar.
// - Con más informes el error de las estimaciones baja.
// - El detalle por jugador (pases, físico…) se acumula en las dos versiones del motor.

import { beforeAll, describe, expect, it } from "vitest";
import { advanceDay, applyCommand, compareView, hashValue, newGame, playerKnowledge, playerSearch, type ClubId, type Game, type PlayerId } from "../src";

let game: Game;
let club: ClubId;
let manager: string;

beforeAll(() => {
  game = newGame({ seed: 41 });
  const w = game.world;
  club = Object.values(w.clubs).filter((c) => c.leagueId && c.nation === "FR").sort((a, b) => b.reputation - a.reputation || a.id.localeCompare(b.id))[0]!.id;
  expect(applyCommand(w, { type: "takeCharge", club, name: "Ana" }).ok).toBe(true);
  manager = Object.keys(w.managers).sort()[0]!;
  for (let d = 0; d < 75; d++) advanceDay(game);
}, 300_000);

describe("comparador", () => {
  it("acumula detalle de juego y físico realista por jugador", () => {
    const w = game.world;
    const rows = Object.values(w.stats).flatMap((t) => Object.values(t)).filter((s) => s.minutes >= 450 && s.detail);
    expect(rows.length).toBeGreaterThan(100);
    for (const s of rows.slice(0, 50)) {
      const km90 = (s.detail!.distance / s.minutes) * 90 / 1000;
      expect(km90).toBeGreaterThan(4);
      expect(km90).toBeLessThan(14);
      expect(s.detail!.passesOk).toBeLessThanOrEqual(s.detail!.passes);
      expect(s.detail!.topSpeed / s.detail!.timed / 10).toBeGreaterThan(20);
    }
  });

  it("propios exactos, ajenos sin informes fuera, y la vista no cambia el mundo", () => {
    const w = game.world;
    const own = w.clubs[club]!.squad[0]!;
    expect(playerKnowledge(w, club, own)?.level).toBe("exact");
    const scouted = new Set(Object.entries(w.scouting).filter(([sid]) => w.staff[sid]?.clubId === club).flatMap(([, b]) => Object.keys(b)));
    const stranger = Object.keys(w.players).sort().find((id) => !scouted.has(id) && w.players[id]!.clubId && w.players[id]!.clubId !== club)! as PlayerId;
    expect(playerKnowledge(w, club, stranger)).toBeNull();
    const before = hashValue(w);
    const v = compareView(w, club, [own, stranger]);
    expect(hashValue(w)).toBe(before);
    expect(v.players.map((p) => p.id)).toEqual([own]);
    expect(v.unknown).toEqual([stranger]);
    expect(playerSearch(w, club, w.players[stranger]!.lastName).some((r) => r.id === stranger)).toBe(false);
  });

  it("seguir a un jugador hace que los ojeadores lo vean cada mes y la información mejora", () => {
    const w = game.world;
    const scouted = new Set(Object.entries(w.scouting).filter(([sid]) => w.staff[sid]?.clubId === club).flatMap(([, b]) => Object.keys(b)));
    const target = Object.keys(w.players).sort().find((id) => !scouted.has(id) && w.players[id]!.clubId && w.players[id]!.clubId !== club && !w.players[id]!.retired)! as PlayerId;
    expect(applyCommand(w, { type: "shortlist", player: target, add: true }, manager as never).ok).toBe(true);
    for (let d = 0; d < 35; d++) advanceDay(game);
    const k1 = playerKnowledge(w, club, target);
    expect(k1).not.toBeNull();
    for (let d = 0; d < 95; d++) advanceDay(game);
    const k2 = playerKnowledge(w, club, target)!;
    expect(k2.reports).toBeGreaterThan(k1!.reports);
    expect(k2.error).toBeLessThan(k1!.error);
  }, 300_000);
});
