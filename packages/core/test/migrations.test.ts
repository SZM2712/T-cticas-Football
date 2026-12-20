// Migraciones del estado guardado (CLAUDE.md: todo cambio de formato tiene migración con test).
/* eslint-disable @typescript-eslint/no-explicit-any -- se manipula JSON de un formato antiguo */

import { describe, expect, it } from "vitest";
import { SAVE_VERSION, advanceDays, applyCommand, migrateWorld, newGame, openGame } from "../src";

/** Convierte un mundo actual en uno con el formato v1 (Fase 1). */
function asV1(): Record<string, unknown> {
  const w = JSON.parse(JSON.stringify(newGame({ seed: 21 }, "quick").world)) as Record<string, any>;
  w.meta.saveVersion = 1;
  delete w.stats;
  delete w.tactics;
  delete w.plans;
  delete w.scouting;
  for (const k of ["managers", "relationships", "trust", "memories", "commitments", "inbox", "dressing", "salts"]) delete w[k];
  for (const p of Object.values(w.players) as Record<string, any>[]) {
    delete p.fitnessDay;
    delete p.suspensions;
    delete p.career;
    for (const k of ["caMonthly", "caYearly", "monthMinutes", "recentMinutes", "recoveryMult", "injuryRiskDelta"]) delete p.development[k];
  }
  for (const s of Object.values(w.staff) as Record<string, any>[]) {
    delete s.attributes.nutrition;
    delete s.attributes.conditioning;
  }
  // Un resultado con el formato antiguo.
  const m = Object.values(w.matches)[0] as Record<string, any> | undefined;
  if (m) m.result = { home: 1, away: 0, quick: true };
  return w;
}

describe("migraciones", () => {
  it("v8 → v9: el día guardado pasa de ser el último simulado a ser el día abierto", () => {
    const game = newGame({ seed: 22 }, "quick");
    advanceDays(game, 3);
    const open = game.world.meta.today;
    // Un guardado v8 apuntaba el último día simulado, uno menos que el abierto.
    const w = JSON.parse(JSON.stringify(game.world)) as Record<string, any>;
    w.meta.saveVersion = 8;
    w.meta.today = open - 1;
    const migrated = migrateWorld(w);
    expect(migrated.meta.saveVersion).toBe(SAVE_VERSION);
    expect(migrated.meta.today).toBe(open);
    // Ningún partido del día abierto está jugado: se simula al avanzar.
    expect(Object.values(migrated.matches).some((m) => m.day === open && m.result)).toBe(false);
  });

  it("v7 → v8: los retirados salen del guardado y los históricos quedan como exjugadores", () => {
    const w = JSON.parse(JSON.stringify(newGame({ seed: 23 }, "quick").world)) as Record<string, any>;
    w.meta.saveVersion = 7;
    delete w.formerPlayers;
    const ids = Object.keys(w.players).sort();
    const [plain, star] = [ids[0]!, ids[1]!];
    for (const id of [plain, star]) {
      const p = w.players[id];
      const club = w.clubs[p.clubId];
      club.squad = club.squad.filter((x: string) => x !== id);
      Object.assign(p, { retired: true, clubId: null, contract: null });
    }
    w.players[plain].reputation = 0.1;
    w.players[star].reputation = 0.9;
    const world = migrateWorld(w);
    expect(world.meta.saveVersion).toBe(SAVE_VERSION);
    expect(world.players[plain]).toBeUndefined();
    expect(world.players[star]).toBeUndefined();
    expect(world.formerPlayers[plain]).toBeUndefined();
    expect(world.formerPlayers[star]!.reputation).toBe(0.9);
    expect(Object.values(world.players).some((p) => p.retired)).toBe(false);
    for (const t of Object.values(world.nationalTeams)) for (const id of t.squad) expect(world.players[id]).toBeDefined();
  });

  it("v3 → v4: el vestuario empieza vacío", () => {
    const w = JSON.parse(JSON.stringify(newGame({ seed: 22 }, "quick").world)) as Record<string, any>;
    w.meta.saveVersion = 3;
    for (const k of ["managers", "relationships", "trust", "memories", "commitments", "inbox", "dressing", "salts"]) delete w[k];
    const world = migrateWorld(w);
    expect(world.meta.saveVersion).toBe(SAVE_VERSION);
    expect(world.relationships).toEqual({});
    expect(world.commitments).toEqual({});
    expect(world.memories).toEqual({});
  });

  it("v4 → v5: cada vestuario gana reuniones y apoyo a la táctica vacíos", () => {
    const g = newGame({ seed: 22 }, "quick");
    const club = Object.values(g.world.clubs).find((c) => c.leagueId)!;
    applyCommand(g.world, { type: "takeCharge", club: club.id, name: "Stefan" });
    const w = JSON.parse(JSON.stringify(g.world)) as Record<string, any>;
    w.meta.saveVersion = 4;
    delete w.dressing[club.id].meetings;
    delete w.dressing[club.id].buyIn;
    const world = migrateWorld(w);
    expect(world.meta.saveVersion).toBe(SAVE_VERSION);
    expect(world.dressing[club.id]!.meetings).toEqual([]);
    expect(world.dressing[club.id]!.buyIn).toEqual({});
    expect(applyCommand(world, { type: "teamMeeting", style: "possession", objective: "topHalf", approach: "meritocracy" }).ok).toBe(true);
  });

  it("v1 → actual: añade los campos nuevos y el mundo se puede seguir jugando", () => {
    const world = migrateWorld(asV1());
    expect(world.meta.saveVersion).toBe(SAVE_VERSION);
    expect(world.stats).toEqual({});
    expect(world.tactics).toEqual({});
    const p = Object.values(world.players)[0]!;
    expect(p.suspensions).toEqual([]);
    expect(p.career).toEqual([]);
    // La forma física se fechó con el último día simulado; desde v9 el guardado apunta el día abierto.
    expect(p.fitnessDay).toBe(world.meta.today - 1);
    expect(world.plans).toEqual({});
    expect(world.scouting).toEqual({});
    expect(p.development.recoveryMult).toBe(1);
    expect(p.development.caMonthly).toEqual([]);
    expect(Object.values(world.staff)[0]!.attributes.nutrition).toBe(8);
    expect(world.managers).toEqual({});
    expect(world.inbox).toEqual([]);
    expect(world.dressing).toEqual({});
    expect(world.salts).toEqual({});
    const game = openGame(world, "quick");
    expect(() => advanceDays(game, 35)).not.toThrow();
  });

  it("un resultado antiguo pasa a tener motor, goles y tarjetas", () => {
    const raw = asV1();
    const m = Object.values(raw.matches as Record<string, any>)[0];
    if (!m) return;
    const world = migrateWorld(raw);
    const r = world.matches[m.id]!.result!;
    expect(r.engine).toBe("quick");
    expect(r.goals).toEqual([]);
    expect(r.cards).toEqual([]);
    expect("quick" in r).toBe(false);
  });

  it("rechaza guardados de una versión futura", () => {
    const raw = asV1();
    (raw.meta as { saveVersion: number }).saveVersion = SAVE_VERSION + 1;
    expect(() => migrateWorld(raw)).toThrow();
  });
});
