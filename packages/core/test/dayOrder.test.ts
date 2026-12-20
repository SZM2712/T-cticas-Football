// Orden del día (decisión AP-1): las órdenes del jugador abren el día, llevan su fecha y le
// afectan; después se simula el día. `meta.today` es siempre el día abierto.

import { describe, expect, it } from "vitest";
import { advanceDay, applyCommand, finishLive, newGame, tacticsView, type EngineMode, type Game, type Match, type PlayerId } from "../src";

/** Toma el primer club de liga y devuelve su próximo partido de liga. */
function setup(seed: number, engine: EngineMode = "quick"): { g: Game; club: string; m: Match; by: string } {
  const g = newGame({ seed }, engine);
  const club = Object.values(g.world.leagues)[0]!.clubs[0]!;
  expect(applyCommand(g.world, { type: "takeCharge", club: club as never, name: "Test" }).ok).toBe(true);
  const by = Object.keys(g.world.managers).sort()[0]!;
  const m = Object.values(g.world.matches)
    .filter((x) => (x.home === club || x.away === club) && g.world.competitions[x.competitionId]?.kind === "league")
    .sort((a, b) => a.day - b.day || a.id.localeCompare(b.id))[0]!;
  return { g, club, m, by };
}

describe("orden del día: las órdenes abren el día", () => {
  it("un mundo nuevo empieza con su primer día abierto, sin simular", () => {
    const g = newGame({ seed: 5 }, "quick");
    const day = g.world.meta.today;
    const played = advanceDay(g);
    // Lo simulado fue el día abierto; ahora está abierto el siguiente.
    expect(played.every((p) => p.match.day === day)).toBe(true);
    expect(g.world.meta.today).toBe(day + 1);
  });

  it("la alineación fijada el día del partido es la que juega, y la orden lleva la fecha de ese día", () => {
    // Motor por LOD: el partido del humano guarda su hoja de alineación.
    const { g, club, m, by } = setup(123, "auto");
    while (g.world.meta.today < m.day) advanceDay(g);
    expect(g.world.meta.today).toBe(m.day);
    expect(m.result).toBeUndefined();

    // Cambia el último titular sugerido por un suplente.
    const tv = tacticsView(g.world, club as never);
    const formation = Object.keys(tv.suggested).sort()[0]!;
    const xi = [...tv.suggested[formation as keyof typeof tv.suggested]!] as PlayerId[];
    const out = xi[xi.length - 1]!;
    const squad = g.world.clubs[club]!.squad;
    const bench = squad.find((id) => !xi.includes(id) && g.world.players[id]!.position === g.world.players[out]!.position)
      ?? squad.find((id) => !xi.includes(id))!;
    xi[xi.length - 1] = bench;
    expect(applyCommand(g.world, { type: "setTactics", team: club as never, plan: { formation: formation as never, lineup: xi } }, by).ok).toBe(true);
    expect(applyCommand(g.world, { type: "setDelegation", press: true }, by).ok).toBe(true);
    const order = g.world.events.at(-1)!;
    expect(order.type).toBe("manager.delegation");
    expect(order.day).toBe(m.day);

    const played = advanceDay(g).find((p) => p.match.id === m.id)!;
    const input = played.input!;
    const sheet = m.home === club ? input.home : input.away;
    expect(sheet.xi.map((p) => p.id)).toContain(bench);
    expect(sheet.xi.map((p) => p.id)).not.toContain(out);
    expect(g.world.meta.today).toBe(m.day + 1);
  });

  it("el día de un partido en directo sigue abierto hasta cerrarlo", () => {
    const { g, m } = setup(31);
    while (g.world.meta.today < m.day) advanceDay(g);
    advanceDay(g, { live: m.id });
    expect(g.live?.match.id).toBe(m.id);
    expect(g.world.meta.today).toBe(m.day);
    finishLive(g);
    expect(m.result).toBeDefined();
    expect(g.world.meta.today).toBe(m.day + 1);
  });
});
