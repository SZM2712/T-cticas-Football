// Vistas de economía (Club, Mercado, Carrera) y prensa de fichajes (Fase 6A).
// - Las vistas son de solo lectura: no cambian el mundo (regla 3).
// - Un fichaje o una venta cara de un club humano abre su narrativa (regla 5: deja huella).

import { beforeAll, describe, expect, it } from "vitest";
import {
  advanceDay, applyCommand, careerView, clubEconomyView, decisionsView, hashValue, marketView, newGame,
  type ClubId, type Game,
} from "../src";

let game: Game;
let club: ClubId;
let manager: string;

beforeAll(() => {
  game = newGame({ seed: 77 });
  const w = game.world;
  club = Object.values(w.clubs).filter((c) => c.leagueId && c.nation === "IT").sort((a, b) => b.reputation - a.reputation || a.id.localeCompare(b.id))[3]!.id;
  expect(applyCommand(w, { type: "takeCharge", club, name: "Ana" }).ok).toBe(true);
  manager = Object.keys(w.managers).sort()[0]!;
  for (let d = 0; d < 3; d++) advanceDay(game);
}, 120_000);

describe("vistas de economía", () => {
  it("no cambian el mundo", () => {
    const w = game.world;
    const before = hashValue(w);
    const club1 = clubEconomyView(w, club);
    const market = marketView(w, manager, { maxAge: 25, minLevel: 10 });
    careerView(w, manager);
    decisionsView(w, manager);
    expect(hashValue(w)).toBe(before);
    expect(club1?.finances.revenue).toBeGreaterThan(0);
    expect(market.results.length).toBeGreaterThan(0);
    expect(market.results.every((r) => r.age <= 25 && r.level >= 10 && r.club?.id !== club)).toBe(true);
  });

  it("la directiva y la afición se describen con palabras, nunca con números", () => {
    const v = clubEconomyView(game.world, club)!;
    expect(typeof v.board?.mood).toBe("string");
    expect(v.fans.segments.every((s) => typeof s.mood === "string")).toBe(true);
    expect(JSON.stringify(v.board)).not.toMatch(/confidence|patience|ambition/);
  });

  it("seguir a un jugador lo pone en la lista corta", () => {
    const w = game.world;
    const target = marketView(w, manager, {}).results[0]!;
    expect(applyCommand(w, { type: "shortlist", player: target.id, add: true }).ok).toBe(true);
    expect(marketView(w, manager, {}).shortlist.map((r) => r.id)).toContain(target.id);
  });
});

describe("prensa de fichajes", () => {
  it("un fichaje caro del club humano abre la narrativa del gran fichaje", () => {
    const w = game.world;
    const c = w.clubs[club]!;
    const signing = Object.values(w.players).find((p) => p.contract && p.contract.clubId !== club && !p.retired)!;
    // El hecho tal como lo emite un traspaso real (executeTransfer).
    w.events.push({ day: w.meta.today, type: "market.transfer", data: { player: signing.id, from: signing.contract!.clubId, to: club, fee: Math.round(c.finances.revenue * 1e6 * 0.2), kind: "transfer" } });
    advanceDay(game);
    const n = Object.values(w.media.narratives).find((x) => x.kind === "bigSigning" && x.club === club);
    expect(n).toBeDefined();
    expect(n!.subject).toEqual({ kind: "player", id: signing.id });
  });

  it("un traspaso barato no da que hablar", () => {
    const w = game.world;
    const cheap = Object.values(w.players).find((p) => p.contract && p.contract.clubId !== club && !p.retired && p.id !== Object.values(w.media.narratives).find((x) => x.kind === "bigSigning")?.subject.id)!;
    w.events.push({ day: w.meta.today, type: "market.transfer", data: { player: cheap.id, from: club, to: cheap.contract!.clubId, fee: 1000, kind: "transfer" } });
    advanceDay(game);
    expect(Object.values(w.media.narratives).some((x) => x.kind === "starSold" && x.club === club)).toBe(false);
  });
});
