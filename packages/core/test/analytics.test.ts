// Departamento de análisis (Fase 6A): el nivel parte del tamaño del club y se mejora invirtiendo.
// - Las vistas no cambian el mundo y esconden lo que el nivel no cubre.
// - La mejora cuesta dinero, tarda y deja evento y correo (regla 5).

import { beforeAll, describe, expect, it } from "vitest";
import {
  advanceDay, analyticsView, applyCommand, hashValue, newGame,
  type ClubId, type Game,
} from "../src";
import { ANALYTICS_UPGRADE } from "../src/config/economy";
import { analyticsTier, sizeTier } from "../src/economy/analytics";

let game: Game;
let club: ClubId;
let manager: string;

beforeAll(() => {
  game = newGame({ seed: 91 });
  const w = game.world;
  // El club de liga con menos ingresos: empieza en el nivel básico.
  club = Object.values(w.clubs).filter((c) => c.leagueId).sort((a, b) => a.finances.revenue - b.finances.revenue || a.id.localeCompare(b.id))[0]!.id;
  expect(applyCommand(w, { type: "takeCharge", club, name: "Ana" }).ok).toBe(true);
  manager = Object.keys(w.managers).sort()[0]!;
  for (let d = 0; d < 2; d++) advanceDay(game);
}, 120_000);

describe("departamento de análisis", () => {
  it("un club pequeño empieza en básico y la vista bloquea lo avanzado", () => {
    const w = game.world;
    expect(sizeTier(w, club)).toBe("basic");
    const before = hashValue(w);
    const v = analyticsView(w, club)!;
    expect(hashValue(w)).toBe(before);
    expect(v.department.tier).toBe("basic");
    expect(v.department.next?.tier).toBe("standard");
    expect(v.team.comparison).toBeUndefined();
    expect(v.economy.wages).toBeUndefined();
    expect(v.sales?.byProduct).toBeUndefined();
  });

  it("la mejora se paga, tarda y al terminar avisa por correo", () => {
    const w = game.world;
    const c = w.clubs[club]!;
    c.finances.balance = Math.max(c.finances.balance, 5e6);
    const balance = c.finances.balance;
    const r = applyCommand(w, { type: "upgradeAnalytics" }, manager as never);
    expect(r.ok).toBe(true);
    expect(c.finances.balance).toBe(balance - ANALYTICS_UPGRADE.standard.cost * 1e6);
    expect((w.economy.ledger[club] ?? []).some((e) => e.kind === "analytics")).toBe(true);
    // Mientras dura la obra no se puede encargar otra.
    expect(applyCommand(w, { type: "upgradeAnalytics" }, manager as never).ok).toBe(false);
    for (let d = 0; d <= ANALYTICS_UPGRADE.standard.days; d++) advanceDay(game);
    expect(analyticsTier(w, club)).toBe("standard");
    expect(w.inbox.some((m) => m.clubId === club && m.kind === "analyticsReady")).toBe(true);
    const v = analyticsView(w, club)!;
    expect(v.economy.wages?.length).toBeGreaterThan(0);
    expect(v.department.next?.tier).toBe("advanced");
  }, 120_000);

  it("sin dinero no se puede mejorar", () => {
    const w = game.world;
    w.clubs[club]!.finances.balance = 0;
    expect(applyCommand(w, { type: "upgradeAnalytics" }, manager as never)).toMatchObject({ ok: false });
  });
});
