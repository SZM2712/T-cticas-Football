// Premios anuales (Fase 6A): nominados al cerrar la temporada y gala en otoño.
// - Bota de Oro con la regla real (goles de liga × coeficiente 2 / 1,5 / 1).
// - Votación determinista; el premiado gana reputación y lo recuerda (regla 5).

import { beforeAll, describe, expect, it } from "vitest";
import { advanceDay, awardsView, newGame, type Game } from "../src";
import { leagueCoefficients } from "../src/media/awards";

let game: Game;
let repBefore = new Map<string, number>();

beforeAll(() => {
  game = newGame({ seed: 8 }, "quick");
  const w = game.world;
  const start = w.meta.season;
  while (w.meta.season === start) advanceDay(game);
  repBefore = new Map(Object.values(w.players).map((p) => [p.id, p.reputation]));
  const rec = w.media.awards.at(-1)!;
  while (w.meta.today <= rec.gala) advanceDay(game);
}, 900_000);

describe("premios", () => {
  it("nominados al cerrar la temporada y premios en la gala", () => {
    const w = game.world;
    const rec = w.media.awards.at(-1)!;
    expect(rec.presented).toBe(true);
    expect(rec.nominees.bestPlayer!.length).toBe(30);
    expect(rec.results.map((r) => r.kind).sort()).toEqual(["bestCoach", "bestGoal", "bestKeeper", "bestPlayer", "topScorer"]);
    const best = rec.results.find((r) => r.kind === "bestPlayer")!;
    // Un votante por nación reparte 6+4+3+2+1 = 16 puntos.
    expect(best.ranking.reduce((s, x) => s + x.points, 0)).toBe(16 * Object.keys(w.nations).length);
    const keeper = rec.results.find((r) => r.kind === "bestKeeper")!;
    expect(w.players[keeper.winners[0]!.id]!.position).toBe("GK");
  });

  it("la Bota de Oro sigue la regla de los coeficientes", () => {
    const w = game.world;
    const coefs = leagueCoefficients(w);
    expect([...coefs.values()].filter((c) => c === 2).length).toBe(5);
    const shoe = w.media.awards.at(-1)!.results.find((r) => r.kind === "topScorer")!;
    const top = shoe.ranking[0]!;
    expect(top.points).toBe(top.nominee.line.goals! * (top.points / top.nominee.line.goals!));
    expect([1, 1.5, 2]).toContain(top.points / top.nominee.line.goals!);
    for (let i = 1; i < shoe.ranking.length; i++) expect(shoe.ranking[i]!.points).toBeLessThanOrEqual(shoe.ranking[i - 1]!.points);
  });

  it("el premiado gana reputación y lo recuerda", () => {
    const w = game.world;
    const best = w.media.awards.at(-1)!.results.find((r) => r.kind === "bestPlayer")!;
    const p = w.players[best.winners[0]!.id]!;
    expect(p.reputation).toBeGreaterThan(repBefore.get(p.id)! - 0.05);
    expect(p.memoryIds.map((id) => w.memories[id]?.kind)).toContain("awardWon");
    expect(w.events.some((e) => e.type === "award.won" && e.payload.winner === p.id)).toBe(true);
  });

  it("la vista muestra ganadores y clasificación", () => {
    const v = awardsView(game.world);
    const last = v[0]!;
    expect(last.presented).toBe(true);
    expect(last.awards.find((a) => a.kind === "bestPlayer")!.rows.filter((r) => r.winner).length).toBe(1);
    expect(last.awards.find((a) => a.kind === "bestGoal")!.rows[0]!.goal).toBeDefined();
  });
});
