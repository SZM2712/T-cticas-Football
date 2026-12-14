// V-MAN (6C.1): los manifiestos reflejan lo que el código hace. Se juega con el mundo envuelto en
// la sonda de accesos y cada lectura o escritura de cada paso tiene que estar declarada. Una
// declaración que la partida no usa se informa (posible dependencia obsoleta o camino no
// ejecutado), sin fallar.

import { beforeAll, describe, expect, it } from "vitest";
import { advanceDay, applyCommand, generateWorld, newGame, openGame, type Command } from "../src";
import { ACTION_TARGET } from "../src/commands";
import { probeWorld, type AccessLog } from "../src/events/accessProbe";
import {
  BOUNDED_CYCLES, COMMON_READS, CORE_INFRA, MANIFESTS, accessorSystem, emitsOf, reactionGraph, type WorldKey,
} from "../src/events/manifests";
import { SYSTEMS, type SystemId } from "../src/events/types";
import { inStep } from "../src/events/log";

let log: AccessLog;
beforeAll(() => {
  const g0 = newGame({ seed: 123 }, "quick");
  const probe = probeWorld(g0.world);
  const game = openGame(probe.world, "quick");
  const w = game.world;
  const club = Object.keys(w.clubs).sort()[0]!;
  applyCommand(w, { type: "takeCharge", club, name: "Ana" } as Command);
  for (let i = 0; i < 60; i++) {
    if (i === 2) applyCommand(w, { type: "teamMeeting", style: "possession", objective: "topHalf", approach: "meritocracy" });
    if (i === 20) applyCommand(w, { type: "talk", player: w.clubs[club]!.squad[0]!, topic: "praise" } as Command);
    if (i === 5) applyCommand(w, { type: "post", intent: "humble", tone: "calm", subject: { kind: "club", id: club } } as Command);
    advanceDay(game);
  }
  log = probe.log;
}, 300_000);

const allowedWrites = (s: SystemId) => new Set<WorldKey>([...MANIFESTS[s].owns, ...MANIFESTS[s].legacyWrites.map((l) => l.slice), ...CORE_INFRA]);
const allowedReads = (s: SystemId) => new Set<WorldKey>([...allowedWrites(s), ...MANIFESTS[s].reads, ...COMMON_READS]);

function badWrites(l: AccessLog): string[] {
  const bad: string[] = [];
  for (const [a, keys] of Object.entries(l.writes)) {
    const s = accessorSystem(a)!;
    for (const k of keys) if (!allowedWrites(s).has(k)) bad.push(`${a} (${s}) escribe ${k}`);
  }
  return bad;
}
function badReads(l: AccessLog): string[] {
  const bad: string[] = [];
  for (const [a, keys] of Object.entries(l.reads)) {
    const s = accessorSystem(a)!;
    for (const k of keys) if (!allowedReads(s).has(k)) bad.push(`${a} (${s}) lee ${k}`);
  }
  return bad;
}

describe("V-MAN: manifiestos", () => {
  it("cada parte del estado tiene exactamente un dueño", () => {
    const keys = Object.keys(generateWorld({ seed: 1 })).sort();
    const owners = new Map<string, SystemId[]>();
    for (const s of SYSTEMS) for (const k of MANIFESTS[s].owns) owners.set(k, [...(owners.get(k) ?? []), s]);
    expect([...owners.keys()].sort()).toEqual(keys);
    for (const [k, list] of owners) expect(list, k).toHaveLength(1);
  });

  it("no se declara como ajeno lo propio, ni dos veces lo mismo", () => {
    for (const s of SYSTEMS) {
      const m = MANIFESTS[s];
      const own = new Set(m.owns);
      for (const k of [...m.reads, ...m.legacyWrites.map((l) => l.slice)]) expect(own.has(k), `${s}: ${k}`).toBe(false);
      expect(new Set(m.reads).size).toBe(m.reads.length);
      expect(new Set(m.legacyWrites.map((l) => l.slice)).size).toBe(m.legacyWrites.length);
    }
  });

  it("todo paso observado pertenece a un sistema", () => {
    const unknown = Object.keys({ ...log.reads, ...log.writes }).filter((a) => !accessorSystem(a));
    expect(unknown).toEqual([]);
  });

  it("ninguna escritura fuera de lo declarado", () => {
    expect(badWrites(log)).toEqual([]);
  });

  it("ninguna lectura fuera de lo declarado", () => {
    expect(badReads(log)).toEqual([]);
  });

  it("la sonda detecta un acceso no declarado (prueba de la propia sonda)", () => {
    const probe = probeWorld(generateWorld({ seed: 2 }));
    const w = probe.world;
    // Un paso de economía que toca los recuerdos (de vestuario) y lee el plan de un jugador.
    inStep(w, "economy", { kind: "rule", rule: "economy.daily" }, () => {
      w.memories["mem_x"] = { id: "mem_x" } as never;
      void w.plans["pl_000001"];
    });
    expect(badWrites(probe.log)).toEqual(["economy.daily (economy) escribe memories"]);
    // Escribir en los recuerdos también es leerlos (se llega a ellos por el mundo).
    expect(badReads(probe.log)).toEqual(["economy.daily (economy) lee memories", "economy.daily (economy) lee plans"]);
  });

  it("informe de cobertura: declaraciones que la partida de prueba no ejercitó", () => {
    const usedR = new Map<SystemId, Set<string>>();
    const usedW = new Map<SystemId, Set<string>>();
    for (const [a, keys] of Object.entries(log.reads)) for (const k of keys) (usedR.get(accessorSystem(a)!) ?? usedR.set(accessorSystem(a)!, new Set()).get(accessorSystem(a)!)!).add(k);
    for (const [a, keys] of Object.entries(log.writes)) for (const k of keys) (usedW.get(accessorSystem(a)!) ?? usedW.set(accessorSystem(a)!, new Set()).get(accessorSystem(a)!)!).add(k);
    const unused: string[] = [];
    for (const s of SYSTEMS) {
      for (const k of MANIFESTS[s].reads) if (!usedR.get(s)?.has(k)) unused.push(`${s} lee ${k}`);
      for (const l of MANIFESTS[s].legacyWrites) if (!usedW.get(s)?.has(l.slice)) unused.push(`${s} escribe ${l.slice}`);
    }
    const seen = new Set(Object.keys(log.reads));
    const unrun = [
      ...SYSTEMS.flatMap((s) => MANIFESTS[s].steps).filter((st) => !seen.has(st)),
      ...Object.keys(ACTION_TARGET).filter((a) => !seen.has(`command:${a}`)).map((a) => `command:${a}`),
    ];
    // Aviso, no fallo: 60 días no cruzan el cierre de temporada ni ejecutan todas las órdenes.
    (globalThis as unknown as { console: { info(s: string): void } }).console.info(`V-MAN · declaraciones sin uso en 60 días: ${unused.length} · pasos sin ejecutar: ${unrun.length}`);
    expect(unrun.length).toBeLessThan(SYSTEMS.flatMap((s) => MANIFESTS[s].steps).length + Object.keys(ACTION_TARGET).length);
  });

  it("cada sistema emite sus tipos; el grafo de reacciones no tiene ciclos sin declarar", () => {
    // Todo tipo tiene un sistema dueño con manifiesto, y los tipos de los pasos heredados están repartidos.
    expect(SYSTEMS.reduce((n, s) => n + emitsOf(s).length, 0)).toBeGreaterThan(40);
    for (const s of ["development", "social", "media", "economy", "match"] as const) expect(emitsOf(s).length, s).toBeGreaterThan(0);
    const g = reactionGraph();
    // Un ciclo se detecta con un recorrido en profundidad; solo se admiten los `boundedCycle`.
    const state = new Map<SystemId, 0 | 1 | 2>();
    const cycles: SystemId[][] = [];
    const visit = (s: SystemId, path: SystemId[]) => {
      state.set(s, 1);
      for (const n of g.get(s) ?? []) {
        if (state.get(n) === 1) cycles.push([...path.slice(path.indexOf(n)), n]);
        else if (!state.get(n)) visit(n, [...path, n]);
      }
      state.set(s, 2);
    };
    for (const s of SYSTEMS) if (!state.get(s)) visit(s, [s]);
    const declared = (c: SystemId[]) => BOUNDED_CYCLES.some((b) => c.every((x) => b.systems.includes(x)));
    expect(cycles.filter((c) => !declared(c))).toEqual([]);
  });
});
